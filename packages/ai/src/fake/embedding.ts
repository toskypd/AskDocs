import { createHash } from 'node:crypto';
import { MockEmbeddingModelV4 } from 'ai/test';
import { contentWords } from '../text.ts';

/**
 * Deterministic offline embedding: each word adds +1 or -1 to a hashed bucket, then the vector is
 * normalised. Same text, same vector; texts sharing words point the same way, so search still works.
 */
export function fakeEmbed(text: string, dimensions: number): number[] {
  const v = new Array<number>(dimensions).fill(0);
  for (const word of contentWords(text)) {
    const h = createHash('sha256').update(word).digest();
    const bucket = h.readUInt32BE(0) % dimensions;
    v[bucket] = (v[bucket] ?? 0) + ((h[4] ?? 0) & 1 ? 1 : -1);
  }
  const norm = Math.hypot(...v);
  if (norm === 0) {
    v[0] = 1; // Empty text still gets a valid unit vector.
    return v;
  }
  return v.map((x) => x / norm);
}

export function createFakeEmbeddingModel(dimensions: number) {
  return new MockEmbeddingModelV4({
    provider: 'fake',
    modelId: 'fake-embedding',
    maxEmbeddingsPerCall: 256,
    doEmbed: async ({ values }) => ({
      embeddings: values.map((t) => fakeEmbed(t, dimensions)),
      usage: { tokens: values.reduce((n, t) => n + contentWords(t).length, 0) },
      warnings: [],
    }),
  });
}
