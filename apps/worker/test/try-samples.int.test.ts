// The trial stack's sample setup (docker-compose.try.yml): a start that failed, for example with a wrong
// OpenRouter key, recovers when the same command is run again after the fix.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkOpenRouterKey,
  KEY_REJECTED,
  loadSamples,
  sampleProject,
  waitForSamples,
} from '@askdocs/api/try-samples';
import { documentRepo } from '@askdocs/db';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startStack } from './stack.ts';

let stack: Awaited<ReturnType<typeof startStack>>;
let dir: string;
const quiet = { log: () => undefined, intervalMs: 200, timeoutMs: 60_000 };

beforeAll(async () => {
  stack = await startStack();
  dir = await mkdtemp(join(tmpdir(), 'askdocs-samples-'));
  await writeFile(join(dir, 'pricing.md'), '# Plans\n\nThe Team plan costs 39 dollars per month.\n');
  await writeFile(join(dir, 'support.md'), '# Support\n\nSupport answers within one business day.\n');
}, 240_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  await stack?.stop();
});

it('queues failed samples again when the command runs again, so the stack recovers', async () => {
  expect(await loadSamples(stack.deps, dir)).toEqual({ queued: 2 });
  expect(await waitForSamples(stack.deps, quiet)).toEqual({ ok: true });

  // What a rejected key leaves behind: every sample failed after its retries.
  const docs = documentRepo(stack.deps.db);
  const project = await sampleProject(stack.deps);
  for (const d of await docs.listForProject(project.id))
    await docs.markFailed(
      d.id,
      d.latestVersion,
      'PROCESSING_FAILED',
      'Processing failed after several attempts.',
    );
  const failed = await waitForSamples(stack.deps, quiet);
  expect(failed).toMatchObject({ ok: false, message: expect.stringContaining('Run the command again') });

  // The key is fixed and the same command runs again: both are processed again, nothing is added twice.
  expect(await loadSamples(stack.deps, dir)).toEqual({ queued: 2 });
  expect(await waitForSamples(stack.deps, quiet)).toEqual({ ok: true });
  const rows = await docs.listForProject(project.id);
  expect(rows.map((d) => [d.status, d.errorMessage])).toEqual([
    ['ready', null],
    ['ready', null],
  ]);
  // A third start finds nothing to do.
  expect(await loadSamples(stack.deps, dir)).toEqual({ queued: 0 });
});

it('says in plain words when OpenRouter rejects the key, and never prints the key', async () => {
  const marker = 'sk-or-v1-test-marker-never-printed';
  const { provider } = stack.deps.ai;
  const key = stack.deps.env.OPENROUTER_API_KEY;
  stack.deps.ai.provider = 'live';
  stack.deps.env.OPENROUTER_API_KEY = marker;
  const sent: string[] = [];
  const rejects = (async (_url: string, init?: RequestInit) => {
    sent.push(new Headers(init?.headers).get('authorization') ?? '');
    return new Response('{"error":{"code":401}}', { status: 401 });
  }) as typeof fetch;
  const lines: string[] = [];
  try {
    const result = await waitForSamples(stack.deps, {
      ...quiet,
      log: (l) => lines.push(l),
      checkKey: () => checkOpenRouterKey(stack.deps.env.OPENROUTER_API_KEY, rejects),
    });
    expect(result).toEqual({ ok: false, message: KEY_REJECTED });
    expect(KEY_REJECTED).toBe(
      'OpenRouter rejected your key. Check OPENROUTER_API_KEY in .env and run the command again.',
    );
    expect(sent).toEqual([`Bearer ${marker}`]); // the key went to OpenRouter only
    expect(JSON.stringify([result, lines])).not.toContain(marker);
  } finally {
    stack.deps.ai.provider = provider;
    stack.deps.env.OPENROUTER_API_KEY = key;
  }
});
