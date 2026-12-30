import { AppError } from '@askdocs/contracts';
import type { RequestHandler, Response } from 'express';
import type { Redis } from 'ioredis';
import type { Logger } from '../logger.ts';
import { keyOf } from './api-key.ts';
import { ownerOf } from './owner.ts';

export interface RateLimitRule {
  name: string;
  limit: number;
  windowSeconds: number;
}

export const CHAT_LIMITS = {
  perKey: { name: 'key', limit: 120, windowSeconds: 60 },
  perIp: { name: 'ip', limit: 20, windowSeconds: 60 },
} as const satisfies Record<string, RateLimitRule>;

/**
 * Fixed-window counters in Redis, per key and (for publishable keys) per IP. Website checks can be faked by scripts, so these
 * are the real abuse limit. If Redis is down the request is allowed and the failure is logged:
 * the monthly quota (in PostgreSQL) still caps cost, and an outage should not take chat down.
 */
export function chatRateLimit(
  redis: Redis,
  logger: Logger,
  rules: Record<keyof typeof CHAT_LIMITS, RateLimitRule> = CHAT_LIMITS,
): RequestHandler {
  return async (req, res, next) => {
    const key = keyOf(res.locals);
    const ip = req.ip ?? 'unknown';
    // The per-IP limit is for widget visitors. A backend using a secret key sends all of its users'
    // questions from one IP, so it is limited per key only (plus the monthly quota).
    const checks: [RateLimitRule, string][] = [[rules.perKey, key.keyId]];
    if (key.kind === 'publishable') checks.push([rules.perIp, `${key.project.id}:${ip}`]);
    try {
      for (const [rule, id] of checks) await hit(redis, res, rule, id, 'Too many questions.');
    } catch (err) {
      if (err instanceof AppError) throw err;
      logger.error({ err: (err as Error).message }, 'rate limiter unavailable; allowing request');
    }
    next();
  };
}

/**
 * Per signed-in owner, for uploads and the admin test chat: owners are allowed in by ALLOWED_EMAILS, but one
 * account still must not fill the parse queue or spend without limit. Fails open like the chat limiter.
 */
export function ownerRateLimit(
  redis: Redis,
  logger: Logger,
  rule: RateLimitRule,
  what: string,
): RequestHandler {
  return async (_req, res, next) => {
    try {
      await hit(redis, res, rule, ownerOf(res.locals).id, what);
    } catch (err) {
      if (err instanceof AppError) throw err;
      logger.error({ err: (err as Error).message }, 'rate limiter unavailable; allowing request');
    }
    next();
  };
}

/** One fixed-window count; throws RATE_LIMITED (with Retry-After) once `id` is over the rule's limit. */
async function hit(redis: Redis, res: Response, rule: RateLimitRule, id: string, what: string) {
  const window = Math.floor(Date.now() / 1000 / rule.windowSeconds);
  const redisKey = `rl:${rule.name}:${id}:${window}`;
  const count = await redis.incr(redisKey);
  if (count === 1) await redis.expire(redisKey, rule.windowSeconds + 1);
  if (count > rule.limit) {
    res.setHeader(
      'retry-after',
      String(rule.windowSeconds - (Math.floor(Date.now() / 1000) % rule.windowSeconds)),
    );
    throw new AppError('RATE_LIMITED', `${what} Please wait a moment and try again.`);
  }
}
