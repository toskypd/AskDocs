import type { Db } from '../client.ts';

export function monthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export type ReserveResult = { ok: true } | { ok: false; reason: 'limit' | 'duplicate' };

export interface UsageOptions {
  /**
   * A reservation older than this (from its latest reserve) no longer counts against the limit: it was left
   * by a crash. The record itself stays "reserved", so a slow answer can still be charged.
   */
  staleReservationMs: number;
}

/**
 * Monthly question limits. A question is reserved before paid work, charged once the first word is
 * sent, and released if the request fails before that. A released request may be retried with the same
 * id; one still in progress or already answered may not, or reusing an id would buy unlimited answers
 * for the price of one.
 */
export function usageRepo(db: Db, options: UsageOptions) {
  const inFlightSince = (now: Date) => new Date(now.getTime() - options.staleReservationMs);
  return {
    async reserve(
      projectId: string,
      requestId: string,
      monthlyLimit: number,
      now = new Date(),
    ): Promise<ReserveResult> {
      return db.$transaction(async (tx) => {
        // One lock per project serialises reservations, so parallel requests cannot overshoot the limit.
        await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${projectId}, 0))`;
        const existing = await tx.usageRecord.findUnique({ where: { requestId } });
        const used = () => usedThisMonth(tx, projectId, now, inFlightSince(now));
        if (existing) {
          if (existing.projectId !== projectId || existing.state !== 'released')
            return { ok: false, reason: 'duplicate' };
          // A released request is retried: it needs room under the limit like a new one.
          if ((await used()) >= monthlyLimit) return { ok: false, reason: 'limit' };
          await tx.usageRecord.update({ where: { requestId }, data: { state: 'reserved', reservedAt: now } });
          return { ok: true };
        }
        if ((await used()) >= monthlyLimit) return { ok: false, reason: 'limit' };
        await tx.usageRecord.create({
          data: {
            projectId,
            requestId,
            kind: 'question',
            state: 'reserved',
            createdAt: now,
            reservedAt: now,
          },
        });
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

    async monthSummary(projectId: string, now = new Date()) {
      const since = monthStart(now);
      const [charged, reserved, tokens, notFound] = await Promise.all([
        db.usageRecord.count({ where: { projectId, createdAt: { gte: since }, state: 'charged' } }),
        db.usageRecord.count({
          where: {
            projectId,
            createdAt: { gte: since },
            state: 'reserved',
            reservedAt: { gte: inFlightSince(now) },
          },
        }),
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

/** Charged questions plus reservations that may still be running (not those left by a crash). */
function usedThisMonth(tx: Pick<Db, 'usageRecord'>, projectId: string, now: Date, inFlightSince: Date) {
  return tx.usageRecord.count({
    where: {
      projectId,
      createdAt: { gte: monthStart(now) },
      OR: [{ state: 'charged' }, { state: 'reserved', reservedAt: { gte: inFlightSince } }],
    },
  });
}
