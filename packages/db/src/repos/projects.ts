import type { Db } from '../client.ts';
import type { Prisma } from '../generated/prisma/client.ts';

/**
 * Owner-scoped project access. Every function takes the owner id, so a route can never
 * read or change another person's project by forgetting a filter.
 */
export function projectRepo(db: Db) {
  const owned = (ownerId: string, id: string) => ({ id, ownerId, deletedAt: null });

  return {
    listForOwner(ownerId: string) {
      return db.project.findMany({ where: { ownerId, deletedAt: null }, orderBy: { createdAt: 'desc' } });
    },

    getForOwner(ownerId: string, id: string) {
      if (!isUuid(id)) return Promise.resolve(null);
      return db.project.findFirst({ where: owned(ownerId, id) });
    },

    countForOwner(ownerId: string) {
      return db.project.count({ where: { ownerId, deletedAt: null } });
    },

    create(ownerId: string, name: string) {
      return db.project.create({ data: { ownerId, name } });
    },

    async updateForOwner(ownerId: string, id: string, data: Prisma.ProjectUpdateInput) {
      if (!isUuid(id)) return null;
      const { count } = await db.project.updateMany({ where: owned(ownerId, id), data });
      return count === 0 ? null : db.project.findFirst({ where: owned(ownerId, id) });
    },

    /** Marks the project deleted so it disappears at once; the purge removes its data afterwards. */
    async softDeleteForOwner(ownerId: string, id: string) {
      if (!isUuid(id)) return false;
      const { count } = await db.project.updateMany({
        where: owned(ownerId, id),
        data: { deletedAt: new Date() },
      });
      return count > 0;
    },

    /** Final removal. Cascades to keys, documents, chunks, conversations and usage. */
    purge(id: string) {
      return db.project.deleteMany({ where: { id, deletedAt: { not: null } } });
    },
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}
