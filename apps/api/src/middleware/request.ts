import { randomUUID } from 'node:crypto';
import type { AppMetrics } from '@askdocs/core';
import type { RequestHandler } from 'express';
import type { Logger } from '../logger.ts';

const VALID_ID = /^[A-Za-z0-9_-]{8,64}$/;

const ID_SEGMENT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Gives every request an id (kept from X-Request-Id when well-formed) and a child logger carrying it. */
export function requestContext(logger: Logger, metrics?: AppMetrics): RequestHandler {
  return (req, res, next) => {
    const incoming = req.get('x-request-id');
    const requestId = incoming && VALID_ID.test(incoming) ? incoming : randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('x-request-id', requestId);
    const log = logger.child({ requestId });
    res.locals.log = log;
    const start = performance.now();
    res.on('finish', () => {
      // originalUrl, because mounted routers rewrite req.path; never the query string.
      const path = req.originalUrl.split('?')[0] ?? '';
      log.info(
        { method: req.method, path, status: res.statusCode, ms: Math.round(performance.now() - start) },
        'request',
      );
      metrics?.httpRequests.inc({
        method: req.method,
        route: path.replace(ID_SEGMENT, ':id').split('/').slice(0, 6).join('/'),
        status: `${Math.floor(res.statusCode / 100)}xx`,
      });
    });
    next();
  };
}

/** The request's logger (carries the request id). */
export function logOf(locals: Record<string, unknown>): Logger {
  return locals.log as Logger;
}
