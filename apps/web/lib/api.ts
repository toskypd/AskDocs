'use client';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** Same-origin call to the API (through the proxy). Throws ApiError with the API's message. */
export async function api<T = unknown>(
  path: string,
  init: RequestInit & { json?: unknown } = {},
): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...rest,
    headers: {
      ...(json !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(rest.headers ?? {}),
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (res.status === 401 && typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } }).error;
    throw new ApiError(
      err?.code ?? `HTTP_${res.status}`,
      err?.message ?? 'Something went wrong.',
      res.status,
    );
  }
  return body as T;
}

export interface Project {
  id: string;
  name: string;
  assistantName: string;
  welcomeMessage: string;
  customInstructions: string;
  suggestedQuestions: string[];
  allowedOrigins: string[];
  monthlyQuestionLimit: number;
  createdAt: string;
}

export interface DocumentRow {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  status: 'queued' | 'parsing' | 'chunking' | 'embedding' | 'indexing' | 'ready' | 'failed';
  processing: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  activeVersion: number | null;
  latestVersion: number;
  pageCount: number | null;
  chunkCount: number | null;
  updatedAt: string;
}

export interface ApiKeyRow {
  id: string;
  kind: 'publishable' | 'secret';
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}
