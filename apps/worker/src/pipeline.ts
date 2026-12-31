import { type AiClients, type DocsAiClient, DocsAiError, embedTexts } from '@askdocs/ai';
import type { DocumentJobData } from '@askdocs/contracts';
import { type AppMetrics, chunkBlocks, chunkId, embeddingText } from '@askdocs/core';
import { type Db, documentRepo } from '@askdocs/db';
import type { SearchIndex } from '@askdocs/search';
import { type FileStorage, storageKeys } from '@askdocs/storage';
import type { Logger } from 'pino';

export interface PipelineDeps {
  db: Db;
  storage: FileStorage;
  docsAi: Pick<DocsAiClient, 'parse'>;
  ai: AiClients;
  search: SearchIndex;
  logger: Logger;
  metrics?: AppMetrics | undefined;
  /** Time limits in milliseconds; the defaults suit production. */
  timeouts?: { parseMs?: number; embedBatchMs?: number } | undefined;
}

/** A failure that retrying cannot fix (locked or broken file, no text). Shown to the owner as-is. */
export class PermanentError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'PermanentError';
    this.code = code;
  }
}

export type PipelineResult = 'ready' | 'superseded' | 'gone' | 'already-ready';

const EMBED_BATCH = 64;
const PARSE_TIMEOUT_MS = 6 * 60_000;
const EMBED_BATCH_TIMEOUT_MS = 2 * 60_000;

/** The job's own signal (BullMQ cancels it on shutdown) plus a time limit, so a hung call cannot block a job. */
const withTimeout = (signal: AbortSignal | undefined, ms: number) =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);

/**
 * parse -> chunk -> embed -> index -> switch version -> ready.
 * Every step is safe to run twice: chunk rows are replaced per version, point ids are derived from
 * (document, version, index), and the switch only applies while this version is still the newest.
 */
export async function processDocument(
  deps: PipelineDeps,
  job: DocumentJobData,
  signal?: AbortSignal,
): Promise<PipelineResult> {
  const { db, storage, docsAi, ai, search } = deps;
  const docs = documentRepo(db);
  const log = deps.logger.child({ documentId: job.documentId, version: job.version });

  const doc = await docs.getForProject(job.projectId, job.documentId);
  if (!doc) return 'gone';
  if (doc.latestVersion !== job.version) return 'superseded';
  if (doc.status === 'ready' && doc.activeVersion === job.version) return 'already-ready';

  const jobStarted = performance.now();
  let stepStarted = jobStarted;
  let stepName = '';
  const STEP_METRIC = { parsing: 'parse', chunking: 'chunk', embedding: 'embed', indexing: 'index' } as const;
  const step = async (status: 'parsing' | 'chunking' | 'embedding' | 'indexing') => {
    if (stepName) deps.metrics?.documentStepMs.observe(performance.now() - stepStarted, { step: stepName });
    stepName = STEP_METRIC[status];
    stepStarted = performance.now();
    if (signal?.aborted) throw signal.reason ?? new Error('aborted');
    if (!(await docs.setStatus(doc.id, job.version, status))) throw new Superseded();
  };

  try {
    await step('parsing');
    const started = performance.now();
    const file = await storage.get(storageKeys.document(job.projectId, doc.id, job.version));
    let parsed: Awaited<ReturnType<DocsAiClient['parse']>>;
    try {
      parsed = await docsAi.parse(file, doc.filename, {
        signal: withTimeout(signal, deps.timeouts?.parseMs ?? PARSE_TIMEOUT_MS),
      });
    } catch (err) {
      if (err instanceof DocsAiError && err.permanent) throw new PermanentError(err.code, err.message);
      throw err;
    }
    log.info(
      { ms: Math.round(performance.now() - started), blocks: parsed.blocks.length, pages: parsed.pageCount },
      'parsed',
    );

    await step('chunking');
    const { chunks, dropped } = chunkBlocks(parsed.blocks, { pageCount: parsed.pageCount });
    if (dropped.length) {
      // Counts at info; the dropped text itself only at debug, since document text is not logged normally.
      log.info(
        { dropped: dropped.map((d) => ({ reason: d.reason, occurrences: d.occurrences })) },
        'dropped text while chunking',
      );
      log.debug({ dropped }, 'dropped text detail');
    }
    if (chunks.length === 0) throw new PermanentError('NO_TEXT', 'No readable text was found in this file.');
    const rows = chunks.map((c) => ({ ...c, id: chunkId(doc.id, job.version, c.index) }));
    await docs.replaceChunks(job.projectId, doc.id, job.version, rows);

    await step('embedding');
    const texts = rows.map((c) => embeddingText(doc.filename, c.headingPath, c.text));
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH) {
      const batch = texts.slice(i, i + EMBED_BATCH);
      const { embeddings } = await embedTexts(
        ai,
        batch,
        withTimeout(signal, deps.timeouts?.embedBatchMs ?? EMBED_BATCH_TIMEOUT_MS),
      );
      vectors.push(...embeddings);
    }

    await step('indexing');
    await search.upsertChunks(
      job.projectId,
      doc.id,
      job.version,
      rows.map((c, i) => ({ id: c.id, dense: vectors[i] as number[], keywordText: texts[i] as string })),
    );

    // Switch: make the new points searchable, point PostgreSQL at the new version, then remove the old one.
    await search.activateVersion(job.projectId, doc.id, job.version);
    if (
      !(await docs.markReady(doc.id, job.version, { pageCount: parsed.pageCount, chunkCount: rows.length }))
    ) {
      throw new Superseded();
    }
    // Older versions only: a newer upload may already be indexing, and its points must survive.
    await search.deleteVersionsBefore(job.projectId, doc.id, job.version);
    await docs.deleteChunksBefore(doc.id, job.version);
    await deleteOlderFiles(storage, job.projectId, doc.id, job.version);
    deps.metrics?.documentStepMs.observe(performance.now() - stepStarted, { step: stepName });
    deps.metrics?.documentStepMs.observe(performance.now() - jobStarted, { step: 'total' });
    log.info({ chunks: rows.length, ms: Math.round(performance.now() - jobStarted) }, 'document ready');
    return 'ready';
  } catch (err) {
    if (err instanceof Superseded) {
      // A newer upload took over; remove only what this run created.
      await search.deleteVersion(job.projectId, doc.id, job.version);
      await docs.deleteChunksOfVersion(doc.id, job.version);
      log.info('superseded by a newer upload');
      return 'superseded';
    }
    throw err;
  }
}

class Superseded extends Error {}

async function deleteOlderFiles(storage: FileStorage, projectId: string, documentId: string, keep: number) {
  for (let v = 1; v < keep; v++) {
    await storage.delete(storageKeys.document(projectId, documentId, v));
  }
}
