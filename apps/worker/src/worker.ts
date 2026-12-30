import {
  DOCUMENT_JOB_OPTIONS,
  DOCUMENT_QUEUE,
  type DocumentJobData,
  documentJobId,
} from '@askdocs/contracts';
import { documentRepo } from '@askdocs/db';
import { type Job, Queue, UnrecoverableError, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { PermanentError, type PipelineDeps, processDocument } from './pipeline.ts';

export interface WorkerSettings {
  concurrency: number;
  lockDurationMs: number;
  stalledIntervalMs: number;
  sweepIntervalMs: number;
  /** A document saved but not queued for this long is re-queued (crash between save and enqueue). */
  queuedGraceMs: number;
  /** A document stuck mid-processing this long with no job is re-queued (lost queue data). */
  processingGraceMs: number;
}

export const DEFAULT_WORKER_SETTINGS: WorkerSettings = {
  concurrency: 2,
  lockDurationMs: 60_000,
  stalledIntervalMs: 30_000,
  sweepIntervalMs: 60_000,
  queuedGraceMs: 2 * 60_000,
  processingGraceMs: 15 * 60_000,
};

export function startDocumentWorker(
  deps: PipelineDeps,
  connection: Redis,
  settings: WorkerSettings = DEFAULT_WORKER_SETTINGS,
) {
  const docs = documentRepo(deps.db);
  const queue = new Queue<DocumentJobData>(DOCUMENT_QUEUE, { connection });

  const worker = new Worker<DocumentJobData>(
    DOCUMENT_QUEUE,
    async (job: Job<DocumentJobData>, _token, signal) => {
      try {
        const result = await processDocument(deps, job.data, signal);
        deps.metrics?.documentJobs.inc({ result });
        return result;
      } catch (err) {
        deps.metrics?.documentJobs.inc({
          result: err instanceof PermanentError ? 'failed_permanent' : 'failed_temporary',
        });
        if (err instanceof PermanentError) {
          await docs.markFailed(job.data.documentId, job.data.version, err.code, err.message);
          // Tells BullMQ not to retry.
          throw new UnrecoverableError(err.message);
        }
        deps.logger.warn(
          { err, documentId: job.data.documentId, attempt: job.attemptsMade + 1 },
          'document job failed; may retry',
        );
        throw err;
      }
    },
    {
      connection,
      concurrency: settings.concurrency,
      lockDuration: settings.lockDurationMs,
      stalledInterval: settings.stalledIntervalMs,
      maxStalledCount: 2,
    },
  );

  worker.on('failed', async (job, err) => {
    if (!job) return;
    const final = err instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!final || err instanceof UnrecoverableError) return;
    try {
      await docs.markFailed(
        job.data.documentId,
        job.data.version,
        'PROCESSING_FAILED',
        'Processing failed after several attempts. Use Retry to try again.',
      );
    } catch (markErr) {
      // The document stays in its processing state; the sweeper re-queues it later.
      deps.logger.error({ err: markErr, documentId: job.data.documentId }, 'could not mark document failed');
    }
  });
  worker.on('error', (err) => deps.logger.error({ err }, 'worker error'));

  const sweep = async () => {
    const now = Date.now();
    const stale = await docs.findStale(
      new Date(now - settings.queuedGraceMs),
      new Date(now - settings.processingGraceMs),
    );
    for (const d of stale) {
      const jobId = documentJobId(d.id, d.latestVersion);
      const existing = await queue.getJob(jobId);
      if (existing) {
        // A waiting or running job will finish the work. A finished one (failed or completed) whose document
        // is still stuck (for example marking it failed did not work) is removed so it can be queued again.
        const state = await existing.getState();
        if (state !== 'failed' && state !== 'completed') continue;
        await existing.remove();
      }
      await queue.add(
        'process',
        { projectId: d.projectId, documentId: d.id, version: d.latestVersion },
        { ...DOCUMENT_JOB_OPTIONS, jobId },
      );
      deps.logger.info({ documentId: d.id, status: d.status }, 'sweeper re-queued document');
    }
  };
  const sweeper = setInterval(() => {
    sweep().catch((err) => deps.logger.error({ err }, 'sweep failed'));
  }, settings.sweepIntervalMs);
  sweeper.unref();

  return {
    worker,
    queue,
    sweep,
    async close() {
      clearInterval(sweeper);
      await worker.close();
      await queue.close();
    },
  };
}
