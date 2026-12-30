import { rm } from 'node:fs/promises';
import { AppError, DOCUMENT_JOB_OPTIONS, type DocumentJobData, documentJobId } from '@askdocs/contracts';
import { cleanFilename, detectFileType, uuidV7 } from '@askdocs/core';
import { type Document, documentRepo, Prisma } from '@askdocs/db';
import { storageKeys, uploadTempDir } from '@askdocs/storage';
import { Router } from 'express';
import type { AppDeps } from '../app.ts';
import { ownerRateLimit } from '../middleware/rate-limit.ts';
import { receiveFile } from '../upload.ts';
import { loadOwnedProject } from './projects.ts';

export function documentView(d: Document) {
  return {
    id: d.id,
    filename: d.filename,
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    status: d.status,
    processing: d.status !== 'ready' && d.status !== 'failed',
    errorCode: d.errorCode,
    errorMessage: d.errorMessage,
    activeVersion: d.activeVersion,
    latestVersion: d.latestVersion,
    pageCount: d.pageCount,
    chunkCount: d.chunkCount,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

export async function enqueueDocument(deps: AppDeps, data: DocumentJobData) {
  const jobId = documentJobId(data.documentId, data.version);
  const old = await deps.queue.getJob(jobId);
  // A finished or failed job with the same id would block a new run, so remove it first.
  if (old && ((await old.isFailed()) || (await old.isCompleted()))) await old.remove();
  await deps.queue.add('process', data, { ...DOCUMENT_JOB_OPTIONS, jobId });
}

export function documentRoutes(deps: AppDeps): Router {
  const r = Router({ mergeParams: true });
  const docs = documentRepo(deps.db);
  const project = (locals: Record<string, unknown>, id: string) => loadOwnedProject(deps, locals, id);

  r.get('/', async (req, res) => {
    const p = await project(res.locals, projectIdOf(req.params));
    res.json({ documents: (await docs.listForProject(p.id)).map(documentView) });
  });

  const uploadLimit = ownerRateLimit(
    deps.redis,
    deps.logger,
    { name: 'uploads', limit: deps.env.UPLOADS_PER_OWNER_PER_HOUR, windowSeconds: 3600 },
    'Too many uploads.',
  );

  // Upload -> check -> store file -> save row (queued) -> add job -> 202.
  r.post('/', uploadLimit, async (req, res) => {
    const p = await project(res.locals, projectIdOf(req.params));
    const file = await receiveFile(req, uploadTempDir(deps.env));
    try {
      const filename = cleanFilename(file.filename);
      const type = detectFileType(file.head, filename);
      if (!type || (type.text && !file.validUtf8)) {
        throw new AppError(
          'UNSUPPORTED_FILE_TYPE',
          'This file type is not supported. Upload PDF, DOCX, PPTX, HTML, Markdown, TXT, PNG or JPG.',
        );
      }

      const duplicate = await docs.findBySha(p.id, file.sha256);
      if (duplicate) {
        // Ready but absent from the search collection in use (AI_PROVIDER or EMBEDDING_MODEL changed since it was
        // processed): the same file is processed again, so re-uploading is all it takes. Otherwise it is a duplicate.
        const version = duplicate.latestVersion;
        if (
          duplicate.status === 'ready' &&
          (await deps.search.countPoints(p.id, duplicate.id)) === 0 &&
          (await docs.requeueReady(p.id, duplicate.id, version))
        ) {
          await enqueueDocument(deps, { projectId: p.id, documentId: duplicate.id, version }).catch((err) =>
            deps.logger.error({ err, documentId: duplicate.id }, 'enqueue failed; sweeper will retry'),
          );
          const updated = await docs.getForProject(p.id, duplicate.id);
          res.status(202).json({ document: documentView(updated as Document), reprocessed: true });
          return;
        }
        res.status(200).json({ document: documentView(duplicate), duplicate: true });
        return;
      }

      const existing = await docs.findByFilename(p.id, filename);
      // Per-project limits. A new version replaces its document, so it adds no document and only its size change.
      const totals = await docs.totalsForProject(p.id);
      if (!existing && totals.documents >= deps.env.MAX_DOCUMENTS_PER_PROJECT) {
        throw new AppError(
          'LIMIT_REACHED',
          `A project can have at most ${deps.env.MAX_DOCUMENTS_PER_PROJECT} documents. Delete some first.`,
        );
      }
      if (
        totals.bytes - (existing?.sizeBytes ?? 0) + file.sizeBytes >
        deps.env.MAX_PROJECT_STORAGE_MB * 1024 * 1024
      ) {
        throw new AppError(
          'LIMIT_REACHED',
          `This project's documents can use at most ${deps.env.MAX_PROJECT_STORAGE_MB} MB. Delete some first.`,
        );
      }
      if (existing) {
        // Same name in the same project: a new version. The current version keeps answering until it is ready.
        const version = existing.latestVersion + 1;
        const storageKey = storageKeys.document(p.id, existing.id, version);
        await deps.storage.putFile(storageKey, file.tempPath);
        let count: number;
        try {
          ({ count } = await docs.newVersion(p.id, existing.id, {
            sha256: file.sha256,
            sizeBytes: file.sizeBytes,
            mimeType: type.mimeType,
            version,
            storageKey,
          }));
        } catch (err) {
          await deps.storage.delete(storageKey);
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
            // The same content was uploaded at the same moment by another request, which won.
            const winner = await docs.findBySha(p.id, file.sha256);
            if (winner) {
              res.status(200).json({ document: documentView(winner), duplicate: true });
              return;
            }
          }
          throw err;
        }
        if (count === 0) {
          await deps.storage.delete(storageKey);
          throw new AppError(
            'CONFLICT',
            'This document is being replaced by another upload. Try again in a moment.',
          );
        }
        // As for new documents: if this fails, the sweeper adds the job within a few minutes.
        await enqueueDocument(deps, { projectId: p.id, documentId: existing.id, version }).catch((err) =>
          deps.logger.error({ err, documentId: existing.id }, 'enqueue failed; sweeper will retry'),
        );
        const updated = await docs.getForProject(p.id, existing.id);
        res.status(202).json({ document: documentView(updated as Document), replaced: true });
        return;
      }

      const id = uuidV7();
      const storageKey = storageKeys.document(p.id, id, 1);
      await deps.storage.putFile(storageKey, file.tempPath);
      let doc: Document;
      try {
        doc = await docs.create({
          id,
          projectId: p.id,
          filename,
          mimeType: type.mimeType,
          sizeBytes: file.sizeBytes,
          sha256: file.sha256,
          storageKey,
          latestVersion: 1,
        });
      } catch (err) {
        await deps.storage.delete(storageKey);
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          // Same file uploaded twice at once: the other request won.
          const winner = await docs.findBySha(p.id, file.sha256);
          if (winner) {
            res.status(200).json({ document: documentView(winner), duplicate: true });
            return;
          }
        }
        throw err;
      }
      // If this fails the row stays queued and the worker's sweeper adds the job within a few minutes.
      await enqueueDocument(deps, { projectId: p.id, documentId: id, version: 1 }).catch((err) =>
        deps.logger.error({ err, documentId: id }, 'enqueue failed; sweeper will retry'),
      );
      res.status(202).json({ document: documentView(doc) });
    } finally {
      await rm(file.tempPath, { force: true });
    }
  });

  r.get('/:docId', async (req, res) => {
    const p = await project(res.locals, projectIdOf(req.params));
    const doc = await docs.getForProject(p.id, req.params.docId);
    if (!doc) throw new AppError('NOT_FOUND', 'Document not found.');
    res.json({ document: documentView(doc) });
  });

  r.delete('/:docId', async (req, res) => {
    const p = await project(res.locals, projectIdOf(req.params));
    const doc = await docs.getForProject(p.id, req.params.docId);
    if (!doc) throw new AppError('NOT_FOUND', 'Document not found.');
    // Vectors, then files, then rows: each step is safe to repeat if a later one fails.
    await deps.search.deleteDocument(p.id, doc.id);
    await deps.storage.deletePrefix(storageKeys.documentPrefix(p.id, doc.id));
    await docs.deleteForProject(p.id, doc.id);
    const job = await deps.queue.getJob(documentJobId(doc.id, doc.latestVersion));
    await job?.remove().catch(() => undefined); // An active job finds the row gone and stops.
    res.status(204).end();
  });

  r.post('/:docId/retry', async (req, res) => {
    const p = await project(res.locals, projectIdOf(req.params));
    const doc = await docs.getForProject(p.id, req.params.docId);
    if (!doc) throw new AppError('NOT_FOUND', 'Document not found.');
    if (!(await docs.requeueFailed(p.id, doc.id)))
      throw new AppError('CONFLICT', 'Only failed documents can be retried.');
    await enqueueDocument(deps, { projectId: p.id, documentId: doc.id, version: doc.latestVersion });
    res.status(202).json({ document: documentView((await docs.getForProject(p.id, doc.id)) as Document) });
  });

  return r;
}

/** The project id from the parent route (`/v1/projects/:id/documents`). */
function projectIdOf(params: object): string {
  return (params as { id?: string }).id ?? '';
}
