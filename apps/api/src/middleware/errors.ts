import { type ApiErrorBody, AppError } from '@docchat/contracts';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { logOf } from './request.ts';

export const notFound: RequestHandler = (_req, _res, next) => {
  next(new AppError('NOT_FOUND', 'Not found.'));
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const requestId = String(res.locals.requestId ?? '');
  let body: ApiErrorBody;
  let status: number;
  if (err instanceof AppError) {
    status = err.status;
    body = {
      error: {
        code: err.code,
        message: err.message,
        requestId,
        ...(err.details ? { details: err.details } : {}),
      },
    };
  } else if (err instanceof ZodError) {
    status = 400;
    body = {
      error: {
        code: 'VALIDATION_FAILED',
        message: 'The request is not valid.',
        requestId,
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  } else if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') {
    status = err.type === 'entity.too.large' ? 413 : 400;
    body = { error: { code: 'BAD_REQUEST', message: 'The request body is not valid JSON.', requestId } };
  } else {
    status = 500;
    logOf(res.locals)?.error({ err }, 'unhandled error');
    body = { error: { code: 'INTERNAL', message: 'Something went wrong.', requestId } };
  }
  if (res.headersSent) {
    res.end();
    return;
  }
  res.status(status).json(body);
};
