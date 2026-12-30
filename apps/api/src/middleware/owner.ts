import { AppError, emailAllowed } from '@askdocs/contracts';
import { fromNodeHeaders } from 'better-auth/node';
import type { RequestHandler } from 'express';
import type { Auth } from '../auth.ts';

export interface Owner {
  id: string;
  email: string;
}

/**
 * Requires a signed-in owner (session cookie) whose email is still in ALLOWED_EMAILS, so removing someone
 * from the list takes effect at once. Puts the owner on res.locals.owner.
 */
export function requireOwner(auth: Pick<Auth, 'api'>, allowedEmails: string[]): RequestHandler {
  return async (req, res, next) => {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) throw new AppError('UNAUTHENTICATED', 'Sign in first.');
    if (!emailAllowed(session.user.email, allowedEmails))
      throw new AppError('FORBIDDEN', 'This account is not allowed to use this server.');
    res.locals.owner = { id: session.user.id, email: session.user.email } satisfies Owner;
    next();
  };
}

/**
 * Owner writes must come from the admin panel's own origin. Browsers send Origin on every cross-site POST, PATCH
 * and DELETE, so a page on another site (or a sibling subdomain, which SameSite cookies do not stop) cannot make a
 * signed-in owner's browser upload, delete or change anything. Requests without Origin come from non-browser
 * clients, which cannot use the owner's cookie.
 */
export function sameOriginWrites(appUrl: string): RequestHandler {
  const allowed = new URL(appUrl).origin;
  return (req, _res, next) => {
    const origin = req.get('origin');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && origin !== undefined && origin !== allowed)
      throw new AppError('FORBIDDEN', 'This request must come from the admin panel.');
    next();
  };
}

export function ownerOf(locals: Record<string, unknown>): Owner {
  const owner = locals.owner as Owner | undefined;
  if (!owner) throw new AppError('UNAUTHENTICATED', 'Sign in first.');
  return owner;
}
