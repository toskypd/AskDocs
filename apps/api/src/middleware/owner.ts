import { AppError } from '@docchat/contracts';
import { fromNodeHeaders } from 'better-auth/node';
import type { RequestHandler } from 'express';
import type { Auth } from '../auth.ts';

export interface Owner {
  id: string;
  email: string;
}

/** Requires a signed-in owner (session cookie). Puts the owner on res.locals.owner. */
export function requireOwner(auth: Auth): RequestHandler {
  return async (req, res, next) => {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) throw new AppError('UNAUTHENTICATED', 'Sign in first.');
    res.locals.owner = { id: session.user.id, email: session.user.email } satisfies Owner;
    next();
  };
}

export function ownerOf(locals: Record<string, unknown>): Owner {
  const owner = locals.owner as Owner | undefined;
  if (!owner) throw new AppError('UNAUTHENTICATED', 'Sign in first.');
  return owner;
}
