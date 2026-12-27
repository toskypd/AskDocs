import type { EmbeddingModel, LanguageModel } from 'ai';

export interface Reranker {
  model: string;
  /** One relevance score per passage, in input order. Higher is more relevant. */
  rerank(query: string, passages: string[], options?: { signal?: AbortSignal }): Promise<number[]>;
}

export interface AiClients {
  provider: 'fake' | 'live';
  embedding: { model: EmbeddingModel; modelId: string; dimensions: number };
  /** Main chat model first, then backups in order. */
  chatModels: { id: string; model: LanguageModel }[];
  rewriteModel: { id: string; model: LanguageModel };
  reranker: Reranker;
  /** Cutoff to use when MIN_RERANK_SCORE is not set. Known for the fake reranker and the default live reranker (measured). */
  defaultMinRerankScore: number | undefined;
}
