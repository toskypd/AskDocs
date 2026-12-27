import type { Db } from '../client.ts';
import type { ApiKeyKind } from '../generated/prisma/client.ts';
import { isUuid } from './projects.ts';

export function apiKeyRepo(db: Db) {
  return {
    create(projectId: string, kind: ApiKeyKind, prefix: string, hash: string) {
      return db.apiKey.create({ data: { projectId, kind, prefix, hash } });
    },

    listForProject(projectId: string) {
      return db.apiKey.findMany({
        where: { projectId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, kind: true, prefix: true, createdAt: true, lastUsedAt: true, revokedAt: true },
      });
    },

    async revoke(projectId: string, keyId: string) {
      if (!isUuid(keyId)) return false;
      const { count } = await db.apiKey.updateMany({
        where: { id: keyId, projectId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (count > 0) return true;
      // Already revoked still counts as success, so revoking twice is safe.
      return (await db.apiKey.count({ where: { id: keyId, projectId } })) > 0;
    },

    /** Looks up an active key and its live project. Revoked keys and deleted projects return null. */
    findActiveByHash(hash: string) {
      return db.apiKey.findFirst({
        where: { hash, revokedAt: null, project: { deletedAt: null } },
        include: { project: true },
      });
    },

    touch(id: string) {
      return db.apiKey.update({ where: { id }, data: { lastUsedAt: new Date() } });
    },
  };
}
