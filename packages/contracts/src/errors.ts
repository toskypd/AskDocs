export const errorCodes = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 400,
  QUESTION_TOO_LONG: 400,
  UNAUTHENTICATED: 401,
  INVALID_API_KEY: 401,
  SECRET_KEY_IN_BROWSER: 403,
  ORIGIN_NOT_ALLOWED: 403,
  FORBIDDEN: 403,
  LIMIT_REACHED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  DUPLICATE_REQUEST: 409,
  FILE_TOO_LARGE: 413,
  UNSUPPORTED_FILE_TYPE: 415,
  RATE_LIMITED: 429,
  QUOTA_EXCEEDED: 429,
  INTERNAL: 500,
  AI_UNAVAILABLE: 503,
  NOT_READY: 503,
} as const;

export type ErrorCode = keyof typeof errorCodes;

export interface ApiErrorBody {
  error: { code: ErrorCode; message: string; requestId: string; details?: unknown };
}

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details: unknown;
  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
    this.status = errorCodes[code];
  }
}
