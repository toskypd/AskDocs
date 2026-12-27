import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { createAiClients, createDocsAiClient } from '@docchat/ai';
import { EnvError, parseServerEnv } from '@docchat/contracts';
import { createMetrics } from '@docchat/core';
import { createDb } from '@docchat/db';
import { collectionName, createSearchIndex } from '@docchat/search';
import { createStorage } from '@docchat/storage';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { DEFAULT_WORKER_SETTINGS, startDocumentWorker } from './worker.ts';

let env: ReturnType<typeof parseServerEnv>;
try {
  env = parseServerEnv();
} catch (err) {
  if (err instanceof EnvError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

const logger = pino({ level: env.LOG_LEVEL, base: { service: 'worker' } });
const db = createDb(env.DATABASE_URL);
const ai = createAiClients(env);
const search = createSearchIndex({
  url: env.QDRANT_URL,
  apiKey: env.QDRANT_API_KEY,
  collection: collectionName(ai.embedding.modelId, ai.embedding.dimensions),
  dimensions: ai.embedding.dimensions,
});
await search.ensureCollection();
const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const docsAi = createDocsAiClient(env.DOCS_AI_URL, env.DOCS_AI_TOKEN, env.RERANK_MODEL);
// Optional tuning, mainly for tests (for example a short lock so a killed worker's job is picked up quickly).
const int = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isInteger(v) && v > 0 ? v : fallback;
};
const settings = {
  ...DEFAULT_WORKER_SETTINGS,
  concurrency: int('WORKER_CONCURRENCY', DEFAULT_WORKER_SETTINGS.concurrency),
  lockDurationMs: int('WORKER_LOCK_DURATION_MS', DEFAULT_WORKER_SETTINGS.lockDurationMs),
  stalledIntervalMs: int('WORKER_STALLED_INTERVAL_MS', DEFAULT_WORKER_SETTINGS.stalledIntervalMs),
};
const metrics = createMetrics();
const running = startDocumentWorker(
  { db, storage: createStorage(env), docsAi, ai, search, logger, metrics },
  connection,
  settings,
);
logger.info({ aiProvider: ai.provider, collection: search.collection }, 'worker started');

// Optional health endpoint for container orchestrators and tests: 200 while the worker is running.
const healthPort = Number(process.env.WORKER_HEALTH_PORT);
const health =
  Number.isInteger(healthPort) && healthPort > 0
    ? createServer((req, res) => {
        if (req.url === '/metrics') {
          // Same rule as the API: only with METRICS_TOKEN, compared in constant time.
          const token = env.METRICS_TOKEN ?? '';
          const given = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '';
          const allowed =
            token !== '' &&
            given.length === token.length &&
            timingSafeEqual(Buffer.from(given), Buffer.from(token));
          if (!allowed) return void res.writeHead(404).end();
          return void res
            .writeHead(200, { 'content-type': 'text/plain; version=0.0.4' })
            .end(metrics.registry.render());
        }
        const ok = req.url === '/healthz' && running.worker.isRunning();
        res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' }).end(JSON.stringify({ ok }));
      }).listen(healthPort)
    : undefined;

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'worker shutting down; finishing active jobs');
  const force = setTimeout(() => process.exit(1), 60_000).unref();
  health?.close();
  await running.close();
  await connection.quit();
  await db.$disconnect();
  clearTimeout(force);
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
