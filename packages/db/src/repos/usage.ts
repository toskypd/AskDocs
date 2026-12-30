import type { Db } from '../client.ts';

export function monthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export type ReserveResult = { ok: true } | { ok: false; reason: 'limit' | 'duplicate' };

/**
 * Monthly question limits. A question is reserved before paid work, charged once the first word is
 * sent, and released if the request fails before that. A released request may be retried with the same
 * id; one still in progress or already answered may not, or reusing an id would buy unlimited answers
 * for the price of one.
 */
export function usageRepo(db: Db) {
  return {
    async reserve(projectId: string, requestId: string, monthlyLimit: number): Promise<ReserveResult> {
      return db.$transaction(async (tx) => {
        // One lock per project serialises reservations, so parallel requests cannot overshoot the limit.
        await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${projectId}, 0))`;
        const existing = await tx.usageRecord.findUnique({ where: { requestId } });
        if (existing) {
          if (existing.projectId !== projectId || existing.state !== 'released')
            return { ok: false, reason: 'duplicate' };
          // A released request is retried: it needs room under the limit like a new one.
          if ((await usedThisMonth(tx, projectId)) >= monthlyLimit) return { ok: false, reason: 'limit' };
          await tx.usageRecord.update({ where: { requestId }, data: { state: 'reserved' } });
          return { ok: true };
        }
        if ((await usedThisMonth(tx, projectId)) >= monthlyLimit) return { ok: false, reason: 'limit' };
        await tx.usageRecord.create({ data: { projectId, requestId, kind: 'question', state: 'reserved' } });
        return { ok: true };
      });
    },

    async charge(requestId: string) {
      await db.usageRecord.updateMany({
        where: { requestId, state: 'reserved' },
        data: { state: 'charged' },
      });
    },

    async recordTokens(requestId: string, inputTokens: number, outputTokens: number, model: string) {
      await db.usageRecord.updateMany({ where: { requestId }, data: { inputTokens, outputTokens, model } });
    },

    async release(requestId: string) {
      await db.usageRecord.updateMany({
        where: { requestId, state: 'reserved' },
        data: { state: 'released' },
      });
    },

    async monthSummary(projectId: string) {
      const since = monthStart();
      const [charged, reserved, tokens, notFound] = await Promise.all([
        db.usageRecord.count({ where: { projectId, createdAt: { gte: since }, state: 'charged' } }),
        db.usageRecord.count({ where: { projectId, createdAt: { gte: since }, state: 'reserved' } }),
        db.usageRecord.aggregate({
          where: { projectId, createdAt: { gte: since } },
          _sum: { inputTokens: true, outputTokens: true },
        }),
        db.message.count({
          where: {
            conversation: { projectId },
            role: 'assistant',
            answerable: false,
            createdAt: { gte: since },
          },
        }),
      ]);
      return {
        since,
        questions: charged,
        inFlight: reserved,
        inputTokens: tokens._sum.inputTokens ?? 0,
        outputTokens: tokens._sum.outputTokens ?? 0,
        notFoundAnswers: notFound,
      };
    },
  };
}

function usedThisMonth(tx: Pick<Db, 'usageRecord'>, projectId: string) {
  return tx.usageRecord.count({
    where: { projectId, createdAt: { gte: monthStart() }, state: { in: ['reserved', 'charged'] } },
  });
}
