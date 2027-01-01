import { type AiClients, embedTexts } from '@askdocs/ai';
import { AppError } from '@askdocs/contracts';
import { CHAT_SETTINGS, type ContextChunk, rerankText } from '@askdocs/core';
import { chatRepo, type Db } from '@askdocs/db';
import type { SearchIndex, SearchMode } from '@askdocs/search';
import type { Logger } from 'pino';

export interface RetrieveDeps {
  db: Db;
  ai: AiClients;
  search: SearchIndex;
  logger: Pick<Logger, 'warn' | 'info'>;
}

export interface RetrieveResult {
  /** Best chunks first, at most `keep`. */
  chunks: ContextChunk[];
  /** False when the reranker failed or timed out and search order was used instead. */
  reranked: boolean;
  timings: { embedMs: number; searchMs: number; rerankMs: number };
  embeddingTokens: number;
}

export interface RetrieveOptions {
  mode?: SearchMode;
  rerank?: boolean;
  keep?: number;
  /** The request's signal: closing the connection cancels the embedding call and the search. */
  signal?: AbortSignal;
}

/**
 * embed -> hybrid search (40 + 40, merged with RRF) -> PostgreSQL check (same project, active version)
 * -> rerank -> best 6. If reranking fails or takes over 2 seconds, search order is used and logged.
 * The embedding call and the search each have a time limit; when one runs out the question fails with
 * AI_UNAVAILABLE, so the reserved question is released instead of hanging.
 */
export async function retrieve(
  deps: RetrieveDeps,
  projectId: string,
  query: string,
  o: RetrieveOptions = {},
): Promise<RetrieveResult> {
  const keep = o.keep ?? CHAT_SETTINGS.keptAfterRerank;
  let t = performance.now();
  const { embeddings, tokens } = await timeLimited(
    'embedding the question',
    CHAT_SETTINGS.embedTimeoutMs,
    o.signal,
    (signal) => embedTexts(deps.ai, [query], signal),
  );
  const embedMs = performance.now() - t;

  t = performance.now();
  const rows = await timeLimited('search', CHAT_SETTINGS.searchTimeoutMs, o.signal, async () => {
    const hits = await deps.search.search(projectId, {
      dense: embeddings[0] as number[],
      text: query,
      mode: o.mode ?? 'hybrid',
      prefetchLimit: CHAT_SETTINGS.prefetchPerSearch,
      limit: CHAT_SETTINGS.mergedResults,
      timeoutMs: CHAT_SETTINGS.searchTimeoutMs,
    });
    const found = await chatRepo(deps.db).activeChunks(
      projectId,
      hits.map((h) => h.chunkId),
    );
    return { hits, found };
  });
  const hits = rows.hits;
  const searchMs = performance.now() - t;
  const scoreOf = new Map(hits.map((h) => [h.chunkId, h.score]));
  let candidates: ContextChunk[] = rows.found.map((r) => ({
    chunkId: r.id,
    documentName: r.document.filename,
    page: r.pageStart,
    heading: r.headingPath,
    text: r.text,
    score: scoreOf.get(r.id) ?? 0,
  }));

  t = performance.now();
  let reranked = false;
  if (o.rerank !== false && candidates.length > 0) {
    try {
      const passages = candidates.map((c) => rerankText(c).slice(0, 2000));
      const scores = await withTimeout(
        (signal) => deps.ai.reranker.rerank(query, passages, { signal }),
        CHAT_SETTINGS.rerankTimeoutMs,
      );
      candidates = candidates
        .map((c, i) => ({ ...c, score: scores[i] ?? Number.NEGATIVE_INFINITY }))
        .sort((a, b) => b.score - a.score);
      reranked = true;
    } catch (err) {
      deps.logger.warn({ err: (err as Error).message }, 'rerank failed or timed out; using search order');
    }
  }
  const rerankMs = performance.now() - t;
  return {
    chunks: candidates.slice(0, keep),
    reranked,
    timings: { embedMs, searchMs, rerankMs },
    embeddingTokens: tokens,
  };
}

/**
 * Runs one step with the request's signal plus a time limit. Gives up as soon as either fires, even if the
 * call ignores its signal. Running out of time becomes AI_UNAVAILABLE; a closed connection rethrows as is.
 */
async function timeLimited<T>(
  step: string,
  ms: number,
  requestSignal: AbortSignal | undefined,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const timeout = AbortSignal.timeout(ms);
  const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout;
  let onAbort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  aborted.catch(() => undefined);
  try {
    return await Promise.race([fn(signal), aborted]);
  } catch (err) {
    if (requestSignal?.aborted) throw err;
    if (timeout.aborted)
      throw new AppError(
        'AI_UNAVAILABLE',
        `The assistant is temporarily unavailable (${step} took too long). Please try again.`,
      );
    throw err;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

export async function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(ac.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          ac.abort();
          reject(new Error(`timed out after ${ms} ms`));
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
