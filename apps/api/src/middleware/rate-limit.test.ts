import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { chatRateLimit } from './rate-limit.ts';

const key = { project: { id: 'p1' }, keyId: 'k1', kind: 'secret' };
const res = () => ({ locals: { key }, setHeader: vi.fn() }) as unknown as Response;
const req = { ip: '203.0.113.9' } as Request;
const logger = { error: vi.fn() } as never;

describe('chatRateLimit', () => {
  it('allows requests under the limit and blocks the one over it', async () => {
    const counts = new Map<string, number>();
    const redis = {
      incr: async (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1).get(k),
      expire: async () => 1,
    } as never;
    const mw = chatRateLimit(redis, logger, {
      perKey: { name: 'key', limit: 2, windowSeconds: 60 },
      perIp: { name: 'ip', limit: 100, windowSeconds: 60 },
    });
    const next = vi.fn();
    await mw(req, res(), next);
    await mw(req, res(), next);
    expect(next).toHaveBeenCalledTimes(2);
    const r = res();
    await expect(mw(req, r, next)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(r.setHeader).toHaveBeenCalledWith('retry-after', expect.any(String));
  });

  it('fails open and logs when Redis is down (documented behaviour)', async () => {
    const redis = {
      incr: async () => Promise.reject(new Error('ECONNREFUSED')),
      expire: async () => 1,
    } as never;
    const log = { error: vi.fn() };
    const next = vi.fn();
    await chatRateLimit(redis, log as never)(req, res(), next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith(expect.anything(), 'rate limiter unavailable; allowing request');
  });
});
