import type { AddressInfo } from 'node:net';
import { createAiClients, createDocsAiClient, embedTexts } from '@askdocs/ai';
import { createApp } from '@askdocs/api';
import { createDeps } from '@askdocs/api/deps';
import { startFakeDocsAi, startInfra, TestClient } from '@askdocs/testkit';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { expect } from 'vitest';
import { startDocumentWorker, type WorkerSettings } from '../src/worker.ts';

export const FAST: WorkerSettings = {
  concurrency: 2,
  lockDurationMs: 5_000,
  stalledIntervalMs: 2_000,
  sweepIntervalMs: 3_600_000, // Tests call sweep() directly.
  queuedGraceMs: 1_000,
  processingGraceMs: 60_000,
};

/** Containers + fake (or real) docs-ai + API + in-process worker. */
export async function startStack(opts: { docsAiUrl?: string; worker?: boolean } = {}) {
  const token = 'test-docs-ai-token-0123456789abcdef';
  const fake = opts.docsAiUrl ? undefined : await startFakeDocsAi(token);
  const infra = await startInfra(
    { qdrant: true, valkey: true },
    { DOCS_AI_URL: opts.docsAiUrl ?? (fake?.url as string), DOCS_AI_TOKEN: token },
  );
  const deps = createDeps(infra.env);
  await deps.search.ensureCollection();
  const server = createApp(deps).listen(0);
  await new Promise((r) => server.once('listening', r));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const connection = new Redis(infra.env.REDIS_URL, { maxRetriesPerRequest: null });
  const pipelineDeps = {
    db: deps.db,
    storage: deps.storage,
    docsAi: createDocsAiClient(infra.env.DOCS_AI_URL, token, infra.env.RERANK_MODEL),
    ai: createAiClients(infra.env),
    search: deps.search,
    logger: pino({ level: 'silent' }),
  };
  const worker = opts.worker === false ? undefined : startDocumentWorker(pipelineDeps, connection, FAST);

  const owner = new TestClient(baseUrl, infra.env.APP_URL);
  await owner.signUp(`owner-${Date.now()}@example.com`);

  const stack = {
    env: infra.env,
    deps,
    pipelineDeps,
    fake,
    worker,
    owner,
    baseUrl,
    async createProject(name = 'Test project') {
      const res = await owner.request('POST', '/v1/projects', { name });
      return res.json.project.id as string;
    },
    async upload(projectId: string, filename: string, content: string | Uint8Array, client = owner) {
      const form = new FormData();
      form.append(
        'file',
        new Blob([typeof content === 'string' ? content : new Uint8Array(content)]),
        filename,
      );
      const res = await fetch(`${baseUrl}/v1/projects/${projectId}/documents`, {
        method: 'POST',
        headers: { cookie: client.cookie, origin: infra.env.APP_URL },
        body: form,
      });
      return { status: res.status, json: (await res.json()) as any };
    },
    async document(projectId: string, docId: string) {
      return (await owner.request('GET', `/v1/projects/${projectId}/documents/${docId}`)).json.document;
    },
    async waitFor(projectId: string, docId: string, statuses: string[], timeoutMs = 60_000) {
      const deadline = Date.now() + timeoutMs;
      let doc: any;
      while (Date.now() < deadline) {
        doc = await stack.document(projectId, docId);
        if (statuses.includes(doc?.status)) return doc;
        await new Promise((r) => setTimeout(r, 200));
      }
      expect.fail(
        `document ${docId} did not reach ${statuses.join('/')} (last: ${doc?.status} ${doc?.errorMessage ?? ''})`,
      );
    },
    /** Active chunk texts found for a query, after the PostgreSQL activeVersion check. */
    async searchTexts(projectId: string, query: string) {
      const [dense] = (await embedTexts(pipelineDeps.ai, [query])).embeddings;
      const hits = await deps.search.search(projectId, { dense: dense as number[], text: query });
      const chunks = await deps.db.chunk.findMany({
        where: { projectId, id: { in: hits.map((h) => h.chunkId) } },
        include: { document: { select: { activeVersion: true } } },
      });
      const byId = new Map(
        chunks.filter((c) => c.version === c.document.activeVersion).map((c) => [c.id, c.text]),
      );
      return hits.map((h) => byId.get(h.chunkId)).filter((t): t is string => t !== undefined);
    },
    async stop() {
      await worker?.close();
      connection.disconnect();
      await new Promise((r) => server.close(r));
      await deps.close();
      await fake?.close();
      await infra.stop();
    },
  };
  return stack;
}
