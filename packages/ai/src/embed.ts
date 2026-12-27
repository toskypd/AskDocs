import { embedMany } from 'ai';
import type { AiClients } from './types.ts';

/** Embeds texts in order. The dimensions are sent so a smaller OpenAI vector size can be configured. */
export async function embedTexts(ai: AiClients, texts: string[], signal?: AbortSignal) {
  if (texts.length === 0) return { embeddings: [] as number[][], tokens: 0 };
  const { embeddings, usage } = await embedMany({
    model: ai.embedding.model,
    values: texts,
    maxParallelCalls: 2,
    maxRetries: 2,
    abortSignal: signal,
    providerOptions: { openai: { dimensions: ai.embedding.dimensions } },
  });
  for (const e of embeddings) {
    if (e.length !== ai.embedding.dimensions) {
      throw new Error(`Embedding has ${e.length} dimensions, expected ${ai.embedding.dimensions}`);
    }
  }
  return { embeddings, tokens: usage.tokens };
}
