import { randomUUID } from 'node:crypto';
import type { AppMetrics } from '@askdocs/core';
import type { Request, RequestHandler, Response } from 'express';
import type { Logger } from '../logger.ts';

const VALID_ID = /^[A-Za-z0-9_-]{8,64}$/;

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
    // Express sets req.route when a route matches, and puts req.baseUrl back when a router is left (for
    // example on the way to the error handler). Note the mount the route matched in, at that moment.
    let route: { path?: unknown } | undefined;
    Object.defineProperty(req, 'route', {
      configurable: true,
      enumerable: true,
      get: () => route,
      set: (value) => {
        route = value;
        res.locals.routeBaseUrl = req.baseUrl;
      },
    });
    res.on('finish', () => {
      // originalUrl, because mounted routers rewrite req.path; never the query string.
      const path = req.originalUrl.split('?')[0] ?? '';
      log.info(
        { method: req.method, path, status: res.statusCode, ms: Math.round(performance.now() - start) },
        'request',
      );
      metrics?.httpRequests.inc({
        method: req.method,
        route: routeTemplate(req, res),
        status: `${Math.floor(res.statusCode / 100)}xx`,
      });
    });
    next();
  };
}

/**
 * Marks where a router is mounted, so metrics can name a route by its template. Every `app.use(path, router)`
 * needs it; a route in an unmarked router is counted as "unmatched".
 */
export function mountedAt(template: string): RequestHandler {
  return (req, res, next) => {
    res.locals.routeMounts = {
      ...(res.locals.routeMounts as Record<string, string>),
      [req.baseUrl]: template,
    };
    next();
  };
}

/**
 * The matched route as a template ("/v1/projects/:id/documents"), never the requested path, so ids, typos
 * and scanners cannot create new metric series. Anything that matched no route is "unmatched".
 */
function routeTemplate(req: Request, res: Response): string {
  const path = (req.route as { path?: unknown } | undefined)?.path;
  if (typeof path !== 'string') return 'unmatched';
  const baseUrl = (res.locals.routeBaseUrl as string | undefined) ?? '';
  const mount = baseUrl ? (res.locals.routeMounts as Record<string, string> | undefined)?.[baseUrl] : '';
  if (mount === undefined) return 'unmatched';
  return `${mount}${path}`.replace(/(.)\/$/, '$1');
}

/** The request's logger (carries the request id). */
export function logOf(locals: Record<string, unknown>): Logger {
  return locals.log as Logger;
}
