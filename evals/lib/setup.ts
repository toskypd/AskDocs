// Shared eval setup: loads config, ingests the made-up corpus into a dedicated project, loads questions.
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createAiClients, createDocsAiClient } from '@askdocs/ai';
import { parseServerEnv } from '@askdocs/contracts';
import { detectFileType, uuidV7 } from '@askdocs/core';
import { createDb, documentRepo } from '@askdocs/db';
import { collectionName, createSearchIndex } from '@askdocs/search';
import { createStorage, storageKeys } from '@askdocs/storage';
import { processDocument } from '@askdocs/worker';
import { pino } from 'pino';

export const ROOT = resolve(import.meta.dirname, '..');

export interface Question {
  id: string;
  type: 'direct' | 'exact' | 'follow-up' | 'not-in-docs' | 'trick';
  split: 'tune' | 'holdout';
  question: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  expected: string[];
  source: string | null;
}

export function argValue(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? (process.argv[i + 1] as string) : fallback;
}

export async function loadQuestions(split: string): Promise<Question[]> {
  const all = JSON.parse(await readFile(join(ROOT, 'questions/questions.json'), 'utf8'))
    .questions as Question[];
  return split === 'all' ? all : all.filter((q) => q.split === split);
}

export async function setup() {
  const env = parseServerEnv();
  const logger = pino({ level: process.env.EVAL_LOG_LEVEL ?? 'warn' });
  const db = createDb(env.DATABASE_URL);
  const ai = createAiClients(env);
  const search = createSearchIndex({
    url: env.QDRANT_URL,
    apiKey: env.QDRANT_API_KEY,
    collection: collectionName(ai.embedding.modelId, ai.embedding.dimensions),
    dimensions: ai.embedding.dimensions,
  });
  await search.ensureCollection();
  const storage = createStorage(env);
  const docsAi = createDocsAiClient(env.DOCS_AI_URL, env.DOCS_AI_TOKEN, env.RERANK_MODEL);

  // A fixed owner and project for evals, so re-runs reuse the ingested corpus.
  const email = 'evals@askdocs.invalid';
  const owner =
    (await db.user.findUnique({ where: { email } })) ??
    (await db.user.create({ data: { id: uuidV7(), email, name: 'Evals', emailVerified: true } }));
  const project =
    (await db.project.findFirst({ where: { ownerId: owner.id, name: 'Eval corpus', deletedAt: null } })) ??
    (await db.project.create({
      data: {
        ownerId: owner.id,
        name: 'Eval corpus',
        assistantName: 'Fernhollow Assistant',
        monthlyQuestionLimit: 100_000,
      },
    }));

  const docs = documentRepo(db);
  const corpusDir = join(ROOT, 'corpus');
  for (const name of (await readdir(corpusDir)).sort()) {
    const bytes = await readFile(join(corpusDir, name));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const existing = await docs.findBySha(project.id, sha256);
    if (existing?.status === 'ready') continue;
    const type = detectFileType(new Uint8Array(bytes.subarray(0, 65536)), name);
    if (!type) throw new Error(`unsupported corpus file ${name}`);
    const id = existing?.id ?? uuidV7();
    const tmp = join(await mkdtemp(join(tmpdir(), 'eval-')), 'f');
    await copyFile(join(corpusDir, name), tmp);
    await storage.putFile(storageKeys.document(project.id, id, 1), tmp);
    if (!existing) {
      await docs.create({
        id,
        projectId: project.id,
        filename: name,
        mimeType: type.mimeType,
        sizeBytes: bytes.length,
        sha256,
        storageKey: storageKeys.document(project.id, id, 1),
      });
    }
    const started = performance.now();
    const result = await processDocument(
      { db, storage, docsAi, ai, search, logger },
      { projectId: project.id, documentId: id, version: 1 },
    );
    console.error(`ingested ${name}: ${result} in ${Math.round(performance.now() - started)} ms`);
  }
  const chunkCount = await db.chunk.count({ where: { projectId: project.id } });
  return { env, db, ai, search, logger, project, chunkCount, close: () => db.$disconnect() };
}
