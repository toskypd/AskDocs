import { createOpenAI } from '@ai-sdk/openai';
import type { ServerEnv } from '@docchat/contracts';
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
  const openai = createOpenAI({ apiKey: env.OPENAI_API_KEY });
  const openrouter = createOpenRouter({ apiKey: env.OPENROUTER_API_KEY });
  const chatIds = [env.CHAT_MODEL, ...env.CHAT_FALLBACK_MODELS.slice(0, 2)].filter((m): m is string =>
    Boolean(m),
  );
  const docsAi = createDocsAiClient(env.DOCS_AI_URL, env.DOCS_AI_TOKEN, env.RERANK_MODEL);
  return {
    provider: 'live',
    embedding: {
      model: openai.embedding(env.EMBEDDING_MODEL),
      modelId: env.EMBEDDING_MODEL,
      dimensions: env.EMBEDDING_DIMENSIONS,
    },
    chatModels: chatIds.map((id) => ({ id, model: openrouter.chat(id) })),
    rewriteModel: { id: env.REWRITE_MODEL as string, model: openrouter.chat(env.REWRITE_MODEL as string) },
    reranker: docsAiReranker(docsAi, env.RERANK_MODEL),
    defaultMinRerankScore: undefined,
  };
}
