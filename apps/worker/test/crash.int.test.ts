import { type ChildProcess, spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack } from './stack.ts';

let stack: Awaited<ReturnType<typeof startStack>>;
const children: ChildProcess[] = [];

beforeAll(async () => {
  stack = await startStack({ worker: false });
});
afterAll(async () => {
  for (const c of children) c.kill('SIGKILL');
  await stack?.stop();
});

function envStrings(env: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    out[k] = Array.isArray(v) ? v.join(',') : String(v);
  }
  return out;
}

function startWorkerProcess() {
  const child = spawn(process.execPath, [resolve(import.meta.dirname, '../src/main.ts')], {
    env: {
      PATH: process.env.PATH ?? '',
      ...envStrings(stack.env as unknown as Record<string, unknown>),
      WORKER_LOCK_DURATION_MS: '4000',
      WORKER_STALLED_INTERVAL_MS: '1500',
    },
    stdio: 'ignore',
  });
  children.push(child);
  return child;
}

describe('test 3: worker killed mid-job', () => {
  it('a restarted worker still finishes the document', async () => {
    const projectId = await stack.createProject();
    stack.fake!.behaviour.parseDelayMs = 8000;
    const up = await stack.upload(projectId, 'crash.md', '# Title\n\nText that must survive a crash.');
    const id = up.json.document.id;

    const first = startWorkerProcess();
    await stack.waitFor(projectId, id, ['parsing'], 30_000);
    first.kill('SIGKILL');
    await new Promise((r) => first.once('exit', r));
    expect((await stack.document(projectId, id)).status).toBe('parsing');

    stack.fake!.behaviour.parseDelayMs = 0;
    startWorkerProcess();
    const doc = await stack.waitFor(projectId, id, ['ready'], 60_000);
    expect(doc.chunkCount).toBe(1);
    expect(await stack.deps.search.countPoints(projectId, id)).toBe(1);
  });
});
