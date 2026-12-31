import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { embedTexts } from '@askdocs/ai';
import { documentJobId } from '@askdocs/contracts';
import { chunkId } from '@askdocs/core';
import { documentRepo } from '@askdocs/db';
import { storageKeys } from '@askdocs/storage';
import { MockEmbeddingModelV4 } from 'ai/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processDocument } from '../src/pipeline.ts';
import { startStack } from './stack.ts';

let stack: Awaited<ReturnType<typeof startStack>>;
beforeAll(async () => {
  stack = await startStack();
});
afterAll(async () => stack?.stop());

const handbook = (refundDays: number) =>
  `# Billing\n\nRefunds on the Pro plan are available within ${refundDays} days of purchase.\n\n# Errors\n\nERR-4012 means the upload exceeded the size limit.`;

describe('document processing', () => {
  it('takes an upload from queued to ready, with chunks and searchable vectors', async () => {
    const projectId = await stack.createProject();
    const up = await stack.upload(projectId, 'handbook.md', handbook(30));
    expect(up.status).toBe(202);
    expect(up.json.document.status).toBe('queued');
    const doc = await stack.waitFor(projectId, up.json.document.id, ['ready']);
    expect(doc).toMatchObject({ activeVersion: 1, chunkCount: 2, errorMessage: null });

    const chunks = await stack.deps.db.chunk.findMany({
      where: { documentId: doc.id },
      orderBy: { index: 'asc' },
    });
    expect(chunks.map((c) => c.headingPath)).toEqual(['Billing', 'Errors']);
    expect(await stack.deps.search.countPoints(projectId, doc.id)).toBe(2);
    expect((await stack.searchTexts(projectId, 'ERR-4012'))[0]).toContain('ERR-4012');
  });

  it('test 2: running the same job twice creates no duplicates', async () => {
    const projectId = await stack.createProject();
    const up = await stack.upload(projectId, 'twice.md', handbook(30));
    const doc = await stack.waitFor(projectId, up.json.document.id, ['ready']);
    // Simulate a retry of a job that had already done its work.
    await stack.deps.db.document.update({ where: { id: doc.id }, data: { status: 'queued' } });
    const job = { projectId, documentId: doc.id, version: 1 };
    const results = await Promise.all([
      processDocument(stack.pipelineDeps, job),
      processDocument(stack.pipelineDeps, job),
    ]);
    expect(results).toEqual(['ready', 'ready']);
    expect(await stack.deps.db.chunk.count({ where: { documentId: doc.id } })).toBe(2);
    expect(await stack.deps.search.countPoints(projectId, doc.id)).toBe(2);
  });

  it('test 13: a replaced document keeps answering during processing, then uses the new text', async () => {
    const projectId = await stack.createProject();
    const v1 = await stack.upload(projectId, 'policy.md', handbook(30));
    const docId = v1.json.document.id;
    await stack.waitFor(projectId, docId, ['ready']);

    stack.fake!.behaviour.parseDelayMs = 3000;
    const v2 = await stack.upload(projectId, 'policy.md', handbook(14));
    expect(v2.status).toBe(202);
    expect(v2.json).toMatchObject({
      replaced: true,
      document: { id: docId, latestVersion: 2, activeVersion: 1 },
    });
    await stack.waitFor(projectId, docId, ['parsing']);
    const during = await stack.searchTexts(projectId, 'refund Pro plan days');
    expect(during.join(' ')).toContain('30 days');
    expect(during.join(' ')).not.toContain('14 days');
    stack.fake!.behaviour.parseDelayMs = 0;

    const done = await stack.waitFor(projectId, docId, ['ready']);
    expect(done.activeVersion).toBe(2);
    const after = await stack.searchTexts(projectId, 'refund Pro plan days');
    expect(after.join(' ')).toContain('14 days');
    expect(after.join(' ')).not.toContain('30 days');
    // The old version is gone everywhere.
    expect(await stack.deps.db.chunk.count({ where: { documentId: docId, version: 1 } })).toBe(0);
    expect(await stack.deps.search.countPoints(projectId, docId)).toBe(2);
    expect(await stack.deps.storage.exists(storageKeys.document(projectId, docId, 1))).toBe(false);
    expect(await stack.deps.storage.exists(storageKeys.document(projectId, docId, 2))).toBe(true);
  });

  it("an older version's clean-up never deletes a newer version that is still indexing", async () => {
    const projectId = await stack.createProject();
    const up = await stack.upload(projectId, 'race.md', handbook(30));
    const docId = up.json.document.id;
    await stack.waitFor(projectId, docId, ['ready']);
    // A v2 is mid-indexing (rows and inactive points written) when v1's clean-up runs.
    const docs = documentRepo(stack.deps.db);
    const id = chunkId(docId, 2, 0);
    await docs.replaceChunks(projectId, docId, 2, [
      { id, index: 0, text: 'v2 text', headingPath: '', pageStart: null, pageEnd: null, tokenCount: 2 },
    ]);
    const [dense] = (await embedTexts(stack.pipelineDeps.ai, ['v2 text'])).embeddings;
    await stack.deps.search.upsertChunks(projectId, docId, 2, [
      { id, dense: dense as number[], keywordText: 'v2 text' },
    ]);

    await stack.deps.search.deleteVersionsBefore(projectId, docId, 1);
    await docs.deleteChunksBefore(docId, 1);
    expect(await stack.deps.db.chunk.count({ where: { documentId: docId, version: 2 } })).toBe(1);
    expect(await stack.deps.search.countPoints(projectId, docId)).toBe(3);

    // v2's own clean-up then removes v1 only.
    await stack.deps.search.deleteVersionsBefore(projectId, docId, 2);
    await docs.deleteChunksBefore(docId, 2);
    expect(await stack.deps.db.chunk.count({ where: { documentId: docId } })).toBe(1);
    expect(await stack.deps.search.countPoints(projectId, docId)).toBe(1);
  });

  it('marks a permanent parse error as failed at once with a clear message, and retry works', async () => {
    const projectId = await stack.createProject();
    const before = stack.fake!.parseCalls;
    stack.fake!.behaviour.failures.push({
      status: 422,
      code: 'PASSWORD_PROTECTED',
      message: 'This PDF is password protected.',
    });
    const up = await stack.upload(projectId, 'locked.md', 'Some text.');
    const failed = await stack.waitFor(projectId, up.json.document.id, ['failed']);
    expect(failed).toMatchObject({
      errorCode: 'PASSWORD_PROTECTED',
      errorMessage: 'This PDF is password protected.',
    });
    expect(stack.fake!.parseCalls - before).toBe(1); // No retries for permanent errors.

    const retry = await stack.owner.request(
      'POST',
      `/v1/projects/${projectId}/documents/${up.json.document.id}/retry`,
    );
    expect(retry.status).toBe(202);
    await stack.waitFor(projectId, up.json.document.id, ['ready']);
  });

  it('retries temporary errors with backoff', async () => {
    const projectId = await stack.createProject();
    stack.fake!.behaviour.failures.push({ status: 503, code: 'PARSER_CRASHED', message: 'crashed' });
    const up = await stack.upload(projectId, 'flaky.md', 'Recovered text.');
    await stack.waitFor(projectId, up.json.document.id, ['ready'], 60_000);
  });

  it('a hung embedding call times out instead of blocking the job', async () => {
    const projectId = await stack.createProject();
    const up = await stack.upload(projectId, 'hang.md', handbook(30));
    const doc = await stack.waitFor(projectId, up.json.document.id, ['ready']);
    await stack.deps.db.document.update({ where: { id: doc.id }, data: { status: 'queued' } });
    let aborted = false;
    // Never answers; gives up only when its signal is aborted.
    const hanging = new MockEmbeddingModelV4({
      doEmbed: ({ abortSignal }) =>
        new Promise((_, reject) =>
          abortSignal?.addEventListener('abort', () => {
            aborted = true;
            reject(abortSignal.reason);
          }),
        ),
    });
    const ai = {
      ...stack.pipelineDeps.ai,
      embedding: { ...stack.pipelineDeps.ai.embedding, model: hanging },
    };
    const started = performance.now();
    await expect(
      processDocument(
        { ...stack.pipelineDeps, ai, timeouts: { parseMs: 60_000, embedBatchMs: 300 } },
        { projectId, documentId: doc.id, version: 1 },
      ),
    ).rejects.toThrow();
    expect(aborted).toBe(true);
    expect(performance.now() - started).toBeLessThan(5_000);
  }, 20_000);

  it('the sweeper queues a document saved without a job', async () => {
    const projectId = await stack.createProject();
    const up = await stack.upload(projectId, 'orphan.md', 'Orphaned text.');
    const id = up.json.document.id;
    await stack.waitFor(projectId, id, ['ready']);
    // Recreate the crash: a row that says queued, with no job behind it.
    await stack.deps.db.document.update({
      where: { id },
      data: { status: 'queued', latestVersion: 2, updatedAt: new Date(Date.now() - 10 * 60_000) },
    });
    await stack.deps.storage.putFile(
      storageKeys.document(projectId, id, 2),
      await tempFile('Orphaned text v2.'),
    );
    expect(await stack.worker!.queue.getJob(documentJobId(id, 2))).toBeUndefined();
    await stack.worker!.sweep();
    const doc = await stack.waitFor(projectId, id, ['ready']);
    expect(doc.activeVersion).toBe(2);
  });

  it('the sweeper re-queues a document stuck in processing whose job already failed', async () => {
    const projectId = await stack.createProject();
    stack.fake!.behaviour.failures.push({ status: 422, code: 'PASSWORD_PROTECTED', message: 'Locked.' });
    const up = await stack.upload(projectId, 'stuck.md', 'Stuck text.');
    const id = up.json.document.id;
    await stack.waitFor(projectId, id, ['failed']);
    const jobId = documentJobId(id, 1);
    expect(await (await stack.worker!.queue.getJob(jobId))?.getState()).toBe('failed');
    // As if marking it failed had not worked: still "parsing", long ago, with the failed job kept in the queue.
    await stack.deps.db.document.update({
      where: { id },
      data: { status: 'parsing', updatedAt: new Date(Date.now() - 60 * 60_000) },
    });
    await stack.worker!.sweep();
    await stack.waitFor(projectId, id, ['ready']);
  });

  it('rejects unsupported, disguised and oversized files, and dedupes identical uploads', async () => {
    const projectId = await stack.createProject();
    expect((await stack.upload(projectId, 'tool.exe', 'MZ\x90\x00binary')).status).toBe(415);
    expect((await stack.upload(projectId, 'fake.pdf', new Uint8Array([0x4d, 0x5a, 0, 1, 2]))).status).toBe(
      415,
    );
    expect((await stack.upload(projectId, 'bad.txt', new Uint8Array([0x68, 0xff, 0xfe, 0x69]))).status).toBe(
      415,
    );
    const big = await stack.upload(projectId, 'big.txt', new Uint8Array(50 * 1024 * 1024 + 1).fill(0x61));
    expect(big.status).toBe(413);
    expect(big.json.error.code).toBe('FILE_TOO_LARGE');
    const leftovers = await readdir(join(stack.env.STORAGE_LOCAL_DIR, '.tmp')).catch(() => []);
    expect(leftovers).toEqual([]);

    const first = await stack.upload(projectId, 'a.txt', 'Same content.');
    const second = await stack.upload(projectId, 'b.txt', 'Same content.');
    expect(first.status).toBe(202);
    expect(second.status).toBe(200);
    expect(second.json).toMatchObject({ duplicate: true, document: { id: first.json.document.id } });
  });

  it('re-uploading an identical file processes it again when the search index in use has none of it', async () => {
    // Switching AI_PROVIDER or EMBEDDING_MODEL uses a new search collection; the old document has no points there.
    const projectId = await stack.createProject();
    const first = await stack.upload(projectId, 'switch.md', handbook(30));
    const docId = first.json.document.id;
    await stack.waitFor(projectId, docId, ['ready']);
    await stack.deps.search.deleteDocument(projectId, docId);
    expect(await stack.searchTexts(projectId, 'ERR-4012')).toEqual([]);

    const again = await stack.upload(projectId, 'switch.md', handbook(30));
    expect(again.status).toBe(202);
    expect(again.json).toMatchObject({ reprocessed: true, document: { id: docId, status: 'queued' } });
    const doc = await stack.waitFor(projectId, docId, ['ready']);
    expect(doc).toMatchObject({ activeVersion: 1, latestVersion: 1, chunkCount: 2 });
    expect(await stack.deps.search.countPoints(projectId, docId)).toBe(2);
    expect((await stack.searchTexts(projectId, 'ERR-4012'))[0]).toContain('ERR-4012');

    // Once indexed, the same file is a plain duplicate again.
    const third = await stack.upload(projectId, 'switch.md', handbook(30));
    expect(third.status).toBe(200);
    expect(third.json).toMatchObject({ duplicate: true, document: { id: docId } });
  });

  it('deletes a document: vectors, chunks, file and row, and deleting again is a 404', async () => {
    const projectId = await stack.createProject();
    const up = await stack.upload(projectId, 'gone.md', handbook(30));
    const id = up.json.document.id;
    await stack.waitFor(projectId, id, ['ready']);
    const del = await stack.owner.request('DELETE', `/v1/projects/${projectId}/documents/${id}`);
    expect(del.status).toBe(204);
    expect(await stack.deps.search.countPoints(projectId, id)).toBe(0);
    expect(await stack.deps.db.chunk.count({ where: { documentId: id } })).toBe(0);
    expect(await stack.deps.storage.exists(storageKeys.document(projectId, id, 1))).toBe(false);
    expect((await stack.owner.request('DELETE', `/v1/projects/${projectId}/documents/${id}`)).status).toBe(
      404,
    );
  });

  it("hides another owner's documents", async () => {
    const projectId = await stack.createProject();
    const up = await stack.upload(projectId, 'mine.md', 'Mine.');
    const { TestClient } = await import('@askdocs/testkit');
    const other = new TestClient(stack.baseUrl, stack.env.APP_URL);
    await other.signUp(`other-${Date.now()}@example.com`);
    expect((await other.request('GET', `/v1/projects/${projectId}/documents`)).status).toBe(404);
    expect(
      (await other.request('GET', `/v1/projects/${projectId}/documents/${up.json.document.id}`)).status,
    ).toBe(404);
    expect((await stack.upload(projectId, 'x.md', 'x', other)).status).toBe(404);
  });

  it('deleting a project removes its vectors, files and rows', async () => {
    const projectId = await stack.createProject();
    const up = await stack.upload(projectId, 'p.md', handbook(30));
    await stack.waitFor(projectId, up.json.document.id, ['ready']);
    expect((await stack.owner.request('DELETE', `/v1/projects/${projectId}`)).status).toBe(204);
    expect(await stack.deps.search.countPoints(projectId)).toBe(0);
    expect(await stack.deps.db.document.count({ where: { projectId } })).toBe(0);
    expect(await stack.deps.storage.exists(storageKeys.document(projectId, up.json.document.id, 1))).toBe(
      false,
    );
  });
});

async function tempFile(content: string) {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'f-'));
  const path = join(dir, 'f');
  await writeFile(path, content);
  return path;
}
