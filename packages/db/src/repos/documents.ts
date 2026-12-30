import type { Db } from '../client.ts';
import type { DocumentStatus, Prisma } from '../generated/prisma/client.ts';
import { isUuid } from './projects.ts';

export interface NewChunk {
  id: string;
  index: number;
  text: string;
  headingPath: string;
  pageStart: number | null;
  pageEnd: number | null;
  tokenCount: number;
}

/** Document and chunk access. Reads that answer users always filter by projectId. */
export function documentRepo(db: Db) {
  /** Updates only while `version` is still the newest upload, so a stale job never overwrites a newer one. */
  const ifLatest = (id: string, version: number) => ({ id, latestVersion: version });

  return {
    listForProject(projectId: string) {
      return db.document.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' } });
    },

    /** Number of documents and their total size (latest versions), for the per-project limits. */
    async totalsForProject(projectId: string) {
      const t = await db.document.aggregate({
        where: { projectId },
        _count: true,
        _sum: { sizeBytes: true },
      });
      return { documents: t._count, bytes: Number(t._sum.sizeBytes ?? 0) };
    },

    getForProject(projectId: string, id: string) {
      if (!isUuid(id)) return Promise.resolve(null);
      return db.document.findFirst({ where: { id, projectId } });
    },

    findBySha(projectId: string, sha256: string) {
      return db.document.findFirst({ where: { projectId, sha256 } });
    },

    findByFilename(projectId: string, filename: string) {
      return db.document.findFirst({ where: { projectId, filename }, orderBy: { createdAt: 'desc' } });
    },

    create(data: Prisma.DocumentUncheckedCreateInput) {
      return db.document.create({ data });
    },

    /** Records a new upload of an existing document. The active version keeps answering meanwhile. */
    newVersion(
      projectId: string,
      id: string,
      data: { sha256: string; sizeBytes: number; mimeType: string; version: number; storageKey: string },
    ) {
      return db.document.updateMany({
        where: { id, projectId, latestVersion: data.version - 1 },
        data: {
          sha256: data.sha256,
          sizeBytes: data.sizeBytes,
          mimeType: data.mimeType,
          storageKey: data.storageKey,
          latestVersion: data.version,
          status: 'queued',
          errorCode: null,
          errorMessage: null,
        },
      });
    },

    async setStatus(id: string, version: number, status: DocumentStatus) {
      const { count } = await db.document.updateMany({ where: ifLatest(id, version), data: { status } });
      return count > 0;
    },

    async markFailed(id: string, version: number, errorCode: string, errorMessage: string) {
      const { count } = await db.document.updateMany({
        where: ifLatest(id, version),
        data: { status: 'failed', errorCode, errorMessage },
      });
      return count > 0;
    },

    /** Switches visitors to `version`. Returns false if a newer upload arrived meanwhile. */
    async markReady(id: string, version: number, stats: { pageCount: number; chunkCount: number }) {
      const { count } = await db.document.updateMany({
        where: ifLatest(id, version),
        data: { status: 'ready', activeVersion: version, errorCode: null, errorMessage: null, ...stats },
      });
      return count > 0;
    },

    /** Queues a ready document's current version to be processed again (its search points are missing). */
    async requeueReady(projectId: string, id: string, version: number) {
      const { count } = await db.document.updateMany({
        where: { id, projectId, status: 'ready', latestVersion: version, activeVersion: version },
        data: { status: 'queued' },
      });
      return count > 0;
    },

    async requeueFailed(projectId: string, id: string) {
      const { count } = await db.document.updateMany({
        where: { id, projectId, status: 'failed' },
        data: { status: 'queued', errorCode: null, errorMessage: null },
      });
      return count > 0;
    },

    /**
     * Replaces all chunk rows of one version. Ids are derived from (document, version, index), so two
     * overlapping runs of the same job write identical rows; skipDuplicates makes the overlap harmless.
     */
    async replaceChunks(projectId: string, documentId: string, version: number, chunks: NewChunk[]) {
      await db.$transaction([
        db.chunk.deleteMany({ where: { documentId, version } }),
        db.chunk.createMany({
          data: chunks.map((c) => ({ ...c, projectId, documentId, version })),
          skipDuplicates: true,
        }),
      ]);
    },

    /** Older versions only; a newer version may be processing (see search.deleteVersionsBefore). */
    deleteChunksBefore(documentId: string, version: number) {
      return db.chunk.deleteMany({ where: { documentId, version: { lt: version } } });
    },

    deleteChunksOfVersion(documentId: string, version: number) {
      return db.chunk.deleteMany({ where: { documentId, version } });
    },

    deleteForProject(projectId: string, id: string) {
      return db.document.deleteMany({ where: { id, projectId } });
    },

    /** Documents left waiting: saved but never queued (crash in between), or orphaned mid-processing. */
    findStale(queuedBefore: Date, processingBefore: Date) {
      return db.document.findMany({
        where: {
          OR: [
            { status: 'queued', updatedAt: { lt: queuedBefore } },
            {
              status: { in: ['parsing', 'chunking', 'embedding', 'indexing'] },
              updatedAt: { lt: processingBefore },
            },
          ],
          project: { deletedAt: null },
        },
        select: { id: true, projectId: true, latestVersion: true, status: true },
        take: 100,
      });
    },
  };
}
