import { AppError } from '@docchat/contracts';
import { hashApiKey, parseApiKey } from '@docchat/core';
import { apiKeyRepo, type Project } from '@docchat/db';
import type { RequestHandler } from 'express';
import type { AppDeps } from '../app.ts';

export interface KeyContext {
  project: Project;
  keyId: string;
  kind: 'publishable' | 'secret';
}

/**
 * Chat routes: `Authorization: Bearer <key>` only (never in the URL). Publishable keys work only from
 * the project's allowed websites; secret keys are refused when sent from a browser.
 * Keys are looked up on every request, so a revoked key stops working at once.
 */
export function requireApiKey(deps: AppDeps): RequestHandler {
  const keys = apiKeyRepo(deps.db);
  return async (req, res, next) => {
    const header = req.get('authorization') ?? '';
    const token = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
    const parsed = token ? parseApiKey(token) : null;
    if (!token || !parsed)
      throw new AppError('INVALID_API_KEY', 'Send a valid API key as "Authorization: Bearer <key>".');
    const key = await keys.findActiveByHash(hashApiKey(token));
    if (!key) throw new AppError('INVALID_API_KEY', 'This API key is not valid or has been revoked.');

    const origin = req.get('origin');
    if (key.kind === 'secret' && origin) {
      throw new AppError(
        'SECRET_KEY_IN_BROWSER',
        'Secret keys (sk_) must only be used from servers. Use a publishable key (pk_) in browsers.',
      );
    }
    if (key.kind === 'publishable') {
      if (!origin || !key.project.allowedOrigins.includes(origin)) {
        throw new AppError(
          'ORIGIN_NOT_ALLOWED',
          'This website is not allowed to use this key. Add it under Embed → Allowed websites.',
        );
      }
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('vary', 'Origin');
      res.setHeader('access-control-expose-headers', 'x-request-id');
    }
    res.locals.key = { project: key.project, keyId: key.id, kind: key.kind } satisfies KeyContext;
    keys.touch(key.id).catch(() => undefined);
    next();
  };
}

export function keyOf(locals: Record<string, unknown>): KeyContext {
  const key = locals.key as KeyContext | undefined;
  if (!key) throw new AppError('INVALID_API_KEY', 'Missing API key.');
  return key;
}

/** Preflight for chat routes. The real request still checks the key and website. */
const CHAT_PATHS = /^\/(chat|widget\/config|messages\/[^/]+\/feedback)$/;

export const chatPreflight: RequestHandler = (req, res, next) => {
  // Only the visitor-facing chat routes answer cross-origin preflights; owner routes never do.
  if (req.method !== 'OPTIONS' || !CHAT_PATHS.test(req.path)) return next();
  const origin = req.get('origin');
  if (origin) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'Origin');
  }
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.setHeader('access-control-allow-headers', 'authorization, content-type, x-request-id');
  res.setHeader('access-control-max-age', '600');
  res.status(204).end();
};
