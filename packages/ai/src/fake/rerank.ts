import { contentWords } from '../text.ts';
import type { Reranker } from '../types.ts';

/** Offline reranker: share of the question's distinct words that appear in the passage (0 to 1). */
export const FAKE_MIN_RERANK_SCORE = 0.34;

export function fakeRerankScore(query: string, passage: string): number {
  const q = new Set(contentWords(query));
  if (q.size === 0) return 0;
  const p = new Set(contentWords(passage));
  let shared = 0;
  for (const w of q) if (p.has(w)) shared++;
  return shared / q.size;
}

export function createFakeReranker(): Reranker {
  return {
    model: 'fake-rerank',
    async rerank(query, passages) {
      return passages.map((p) => fakeRerankScore(query, p));
    },
  };
}
