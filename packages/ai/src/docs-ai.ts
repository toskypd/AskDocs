import { z } from 'zod';
import type { Reranker } from './types.ts';

const blockSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('heading'),
    level: z.number().int(),
    text: z.string(),
    page: z.number().int().nullable(),
  }),
  z.object({ type: z.literal('paragraph'), text: z.string(), page: z.number().int().nullable() }),
  z.object({ type: z.literal('table'), markdown: z.string(), page: z.number().int().nullable() }),
]);

export const parseResultSchema = z.object({
  pageCount: z.number().int().nonnegative(),
  blocks: z.array(blockSchema),
});
export type ParsedBlock = z.infer<typeof blockSchema>;
export type ParseResult = z.infer<typeof parseResultSchema>;

/** Error from the parsing service. `permanent` errors (bad or locked files) must not be retried. */
export class DocsAiError extends Error {
  readonly code: string;
  readonly permanent: boolean;
  constructor(code: string, message: string, permanent: boolean) {
    super(message);
    this.name = 'DocsAiError';
    this.code = code;
    this.permanent = permanent;
  }
}

export interface DocsAiClient {
  parse(file: Blob, filename: string, options?: { signal?: AbortSignal }): Promise<ParseResult>;
  rerank(query: string, passages: string[], options?: { signal?: AbortSignal }): Promise<number[]>;
  health(options?: { signal?: AbortSignal }): Promise<boolean>;
}

export function createDocsAiClient(baseUrl: string, token: string, rerankModel: string): DocsAiClient {
  const headers = { 'x-internal-token': token };
  const url = (path: string) => new URL(path, baseUrl).toString();

  async function fail(res: Response): Promise<never> {
    let code = `HTTP_${res.status}`;
    let message = res.statusText;
    try {
      const body = (await res.json()) as { error?: { code?: string; message?: string } };
      code = body.error?.code ?? code;
      message = body.error?.message ?? message;
    } catch {
      // Body was not JSON; keep the status text.
    }
    // 4xx means the file itself is the problem; 5xx and timeouts may succeed on retry.
    throw new DocsAiError(
      code,
      message,
      res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429,
    );
  }

  return {
    async parse(file, filename, options = {}) {
      const form = new FormData();
      form.append('file', file, filename);
      const res = await fetch(url('/parse'), {
        method: 'POST',
        headers,
        body: form,
        signal: options.signal ?? null,
      });
      if (!res.ok) return fail(res);
      return parseResultSchema.parse(await res.json());
    },
    async rerank(query, passages, options = {}) {
      const res = await fetch(url('/rerank'), {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ query, passages, model: rerankModel }),
        signal: options.signal ?? null,
      });
      if (!res.ok) return fail(res);
      const { scores } = z.object({ scores: z.array(z.number()) }).parse(await res.json());
      if (scores.length !== passages.length)
        throw new DocsAiError('BAD_RERANK', 'score count mismatch', false);
      return scores;
    },
    async health(options = {}) {
      try {
        const res = await fetch(url('/health'), { signal: options.signal ?? AbortSignal.timeout(2000) });
        return res.ok;
      } catch {
        return false;
      }
    },
  };
}

export function docsAiReranker(client: DocsAiClient, model: string): Reranker {
  return { model, rerank: (q, p, o) => client.rerank(q, p, o) };
}
