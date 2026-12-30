import { describe, expect, it, vi } from 'vitest';
import { requireOwner, sameOriginWrites } from './owner.ts';

const authFor = (email: string) =>
  ({ api: { getSession: async () => ({ user: { id: 'u1', email } }) } }) as never;
const req = { headers: {} } as never;

describe('requireOwner', () => {
  it('turns away a signed-in account that is no longer in ALLOWED_EMAILS', async () => {
    const res = { locals: {} as Record<string, unknown> };
    const next = vi.fn();
    await expect(
      requireOwner(authFor('old@example.com'), ['@team.example'])(req, res as never, next),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(next).not.toHaveBeenCalled();

    await requireOwner(authFor('new@team.example'), ['@team.example'])(req, res as never, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.locals.owner).toEqual({ id: 'u1', email: 'new@team.example' });
  });

  it('refuses owner writes from another site, but not reads or non-browser clients', () => {
    const check = sameOriginWrites('https://chat.example.com');
    const call = (method: string, origin?: string) => {
      const next = vi.fn();
      const req = { method, get: (h: string) => (h === 'origin' ? origin : undefined) } as never;
      check(req, {} as never, next);
      return next.mock.calls.length;
    };
    expect(() => call('POST', 'https://evil.example')).toThrow(/admin panel/);
    expect(() => call('DELETE', 'https://sub.chat.example.com')).toThrow(/admin panel/);
    expect(call('POST', 'https://chat.example.com')).toBe(1);
    expect(call('GET', 'https://evil.example')).toBe(1);
    expect(call('POST', undefined)).toBe(1);
  });
});
