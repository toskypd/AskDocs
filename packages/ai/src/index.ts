import { createOpenAI } from '@ai-sdk/openai';
import type { ServerEnv } from '@askdocs/contracts';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { createDocsAiClient, docsAiReranker } from './docs-ai.ts';
import { createFakeEmbeddingModel } from './fake/embedding.ts';
import { createFakeChatModel, createFakeRewriteModel, type FakeLlmOptions } from './fake/llm.ts';
import { createFakeReranker, FAKE_MIN_RERANK_SCORE } from './fake/rerank.ts';
import type { AiClients } from './types.ts';

export * from './docs-ai.ts';
export * from './embed.ts';
export { fakeEmbed } from './fake/embedding.ts';
export { createFakeChatModel, createFakeRewriteModel, fakeAnswer } from './fake/llm.ts';
export { createFakeReranker, FAKE_MIN_RERANK_SCORE, fakeRerankScore } from './fake/rerank.ts';
export { contentWords } from './text.ts';
export * from './types.ts';

type AiEnv = Pick<
  ServerEnv,
  | 'NODE_ENV'
  | 'AI_PROVIDER'
  | 'OPENAI_API_KEY'
  | 'OPENROUTER_API_KEY'
  | 'CHAT_MODEL'
  | 'CHAT_FALLBACK_MODELS'
  | 'REWRITE_MODEL'
  | 'EMBEDDING_MODEL'
  | 'EMBEDDING_DIMENSIONS'
  | 'RERANK_MODEL'
  | 'DOCS_AI_URL'
  | 'DOCS_AI_TOKEN'
>;

/**
 * Measured "not found" cutoffs per reranker (docs/EVAL_RESULTS.md): low enough that no answerable test question
 * was rejected, with margin. MIN_RERANK_SCORE overrides it; other rerankers have no gate until measured.
 */
const LIVE_MIN_RERANK_SCORES: Record<string, number> = { 'Xenova/ms-marco-MiniLM-L-6-v2': -7 };

// Answers come from the given sources, so hidden reasoning only adds delay and cost (and some models reason by
// default, spending the output-token limit before any visible text). Models without reasoning ignore this.
const NO_REASONING = { reasoning: { effort: 'none' as const } };

export const FAKE_AI_WARNING =
  'AI_PROVIDER=fake: answers are copied from the documents by a test model, not written by an LLM. Set AI_PROVIDER=live for real answers.';

/** Fake mode is for tests and offline development only; it must never be mistaken for real answers. */
export function warnIfFakeAi(ai: Pick<AiClients, 'provider'>, logger: { warn(msg: string): void }): void {
  if (ai.provider === 'fake') logger.warn(FAKE_AI_WARNING);
}

export function createAiClients(env: AiEnv, fake: FakeLlmOptions = {}): AiClients {
  if (env.AI_PROVIDER === 'fake') {
    if (env.NODE_ENV === 'production') throw new Error('Fake AI providers are not allowed in production.');
    return {
      provider: 'fake',
      embedding: {
        model: createFakeEmbeddingModel(env.EMBEDDING_DIMENSIONS),
        modelId: 'fake-embedding',
        dimensions: env.EMBEDDING_DIMENSIONS,
      },
      chatModels: [{ id: 'fake-chat', model: createFakeChatModel(fake) }],
      rewriteModel: { id: 'fake-rewrite', model: createFakeRewriteModel() },
      reranker: createFakeReranker(),
      defaultMinRerankScore: FAKE_MIN_RERANK_SCORE,
    };
  }
  const openrouter = createOpenRouter({ apiKey: env.OPENROUTER_API_KEY });
  const chatIds = [env.CHAT_MODEL, ...env.CHAT_FALLBACK_MODELS.slice(0, 2)].filter((m): m is string =>
    Boolean(m),
  );
  const docsAi = createDocsAiClient(env.DOCS_AI_URL, env.DOCS_AI_TOKEN, env.RERANK_MODEL);
  return {
    provider: 'live',
    embedding: {
      model: liveEmbeddingModel(env, openrouter),
      modelId: env.EMBEDDING_MODEL,
      dimensions: env.EMBEDDING_DIMENSIONS,
    },
    chatModels: chatIds.map((id) => ({ id, model: openrouter.chat(id, NO_REASONING) })),
    rewriteModel: {
      id: env.REWRITE_MODEL as string,
      model: openrouter.chat(env.REWRITE_MODEL as string, NO_REASONING),
    },
    reranker: docsAiReranker(docsAi, env.RERANK_MODEL),
    defaultMinRerankScore: LIVE_MIN_RERANK_SCORES[env.RERANK_MODEL],
  };
}

/**
 * Embeddings go through OpenRouter by default, so one key covers everything. With OPENAI_API_KEY set they go
 * to OpenAI directly. Either way the same model makes the same vectors, so the search collection is shared.
 */
function liveEmbeddingModel(env: AiEnv, openrouter: ReturnType<typeof createOpenRouter>) {
  if (env.OPENAI_API_KEY) return createOpenAI({ apiKey: env.OPENAI_API_KEY }).embedding(env.EMBEDDING_MODEL);
  return openrouter.textEmbeddingModel(openRouterEmbeddingId(env.EMBEDDING_MODEL));
}

/** OpenRouter names models `vendor/model`; a bare OpenAI name such as `text-embedding-3-small` gets `openai/`. */
export function openRouterEmbeddingId(model: string): string {
  return model.includes('/') ? model : `openai/${model}`;
}
