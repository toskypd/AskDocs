import { createAiClients, createDocsAiClient } from '@askdocs/ai';
import { DOCUMENT_QUEUE, type DocumentJobData, parseServerEnv, type ServerEnv } from '@askdocs/contracts';
import { createMetrics } from '@askdocs/core';
import { createDb, projectRepo } from '@askdocs/db';
import { collectionName, createSearchIndex } from '@askdocs/search';
import { createStorage, storageKeys } from '@askdocs/storage';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { AppDeps } from './app.ts';
import { createAuth } from './auth.ts';
import { createLogger } from './logger.ts';

/** Builds real dependencies from the environment. Throws (and the process exits) if config is invalid. */
export function createDeps(env: ServerEnv = parseServerEnv()): AppDeps & { close(): Promise<void> } {
  const logger = createLogger(env.LOG_LEVEL);
  const db = createDb(env.DATABASE_URL);
  const auth = createAuth(env, db);
  const ai = createAiClients(env);
  const search = createSearchIndex({
    url: env.QDRANT_URL,
    apiKey: env.QDRANT_API_KEY,
    collection: collectionName(ai.embedding.modelId, ai.embedding.dimensions),
    dimensions: ai.embedding.dimensions,
  });
  const storage = createStorage(env);
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true });
  redis.on('error', (err) => logger.warn({ err: err.message }, 'redis connection error'));
  const queue = new Queue<DocumentJobData>(DOCUMENT_QUEUE, { connection: redis });
  const docsAi = createDocsAiClient(env.DOCS_AI_URL, env.DOCS_AI_TOKEN, env.RERANK_MODEL);
  return {
    env,
    db,
    auth,
    logger,
    search,
    storage,
    queue,
    redis,
    ai,
    metrics: createMetrics(),
    readiness: {
      postgres: async () => (await db.$queryRaw<{ ok: number }[]>`select 1 as ok`).length === 1,
      redis: async () => (await redis.ping()) === 'PONG',
      qdrant: () => search.health(),
      docsAi: () => docsAi.health(),
    },
    async purgeProject(projectId) {
      // Vectors, files, then rows (rows cascade to documents, chunks, chats and usage). Safe to repeat.
      await search.deleteProject(projectId);
      await storage.deletePrefix(storageKeys.projectPrefix(projectId));
      await projectRepo(db).purge(projectId);
    },
    async close() {
      await queue.close();
      redis.disconnect();
      await db.$disconnect();
    },
  };
}
