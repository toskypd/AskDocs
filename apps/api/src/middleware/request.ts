import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Logger } from '../logger.ts';

const VALID_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** Gives every request an id (kept from X-Request-Id when well-formed) and a child logger carrying it. */
export function requestContext(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const incoming = req.get('x-request-id');
    const requestId = incoming && VALID_ID.test(incoming) ? incoming : randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('x-request-id', requestId);
    const log = logger.child({ requestId });
    res.locals.log = log;
    const start = performance.now();
    res.on('finish', () => {
      // Path only, never the query string, so nothing sensitive leaks into logs.
      log.info(
        {
          method: req.method,
          path: req.path,
          status: res.statusCode,
          ms: Math.round(performance.now() - start),
        },
        'request',
      );
    });
    next();
  };
}

/** The request's logger (carries the request id). */
export function logOf(locals: Record<string, unknown>): Logger {
  return locals.log as Logger;
}
