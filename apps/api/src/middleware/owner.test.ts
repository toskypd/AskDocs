import { describe, expect, it, vi } from 'vitest';
import { requireOwner } from './owner.ts';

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
});
