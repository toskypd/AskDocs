// The sample project for docker-compose.try.yml: load the sample documents, then wait until they are ready.
// Used by try-setup.ts; kept apart from it so the tests can call these without running a script.
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEMO_LOGIN } from '@askdocs/contracts';
import { detectFileType, uuidV7 } from '@askdocs/core';
import { documentRepo } from '@askdocs/db';
import { storageKeys } from '@askdocs/storage';
import type { AppDeps } from './app.ts';
import { enqueueDocument } from './routes/documents.ts';

export const SAMPLE_PROJECT = 'Fernhollow Cloud (sample documents)';
export const KEY_REJECTED =
  'OpenRouter rejected your key. Check OPENROUTER_API_KEY in .env and run the command again.';

export async function sampleProject(deps: AppDeps) {
  const { email, password } = DEMO_LOGIN;
  if (!(await deps.db.user.findUnique({ where: { email } })))
    await deps.auth.api.signUpEmail({ body: { email, password, name: 'Demo Owner' } });
  const owner = await deps.db.user.findUniqueOrThrow({ where: { email } });
  return (
    (await deps.db.project.findFirst({
      where: { ownerId: owner.id, name: SAMPLE_PROJECT, deletedAt: null },
    })) ??
    (await deps.db.project.create({
      data: {
        ownerId: owner.id,
        name: SAMPLE_PROJECT,
        assistantName: 'Fernhollow Assistant',
        suggestedQuestions: [
          'How much does the Team plan cost per month?',
          'How fast does support answer on the Team plan?',
          'Do you integrate with Shopify?',
        ],
      },
    }))
  );
}

/** Adds each sample document once, and queues again any that failed or are missing from the search index. */
export async function loadSamples(deps: AppDeps, samplesDir: string): Promise<{ queued: number }> {
  const docs = documentRepo(deps.db);
  const project = await sampleProject(deps);
  await deps.search.ensureCollection();
  let queued = 0;
  for (const name of (await readdir(samplesDir)).sort()) {
    const path = join(samplesDir, name);
    const bytes = await readFile(path);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const existing = await docs.findBySha(project.id, sha256);
    if (existing) {
      const version = existing.latestVersion;
      // Failed before, for example with a wrong OpenRouter key that has since been fixed: try again.
      const retry = existing.status === 'failed' && (await docs.requeueFailed(project.id, existing.id));
      // Processed before, but not in the search index now in use (for example after adding an OpenRouter
      // key, which switches to real embeddings): process it again, like a re-upload would.
      const reindex =
        !retry &&
        existing.status === 'ready' &&
        (await deps.search.countPoints(project.id, existing.id)) === 0 &&
        (await docs.requeueReady(project.id, existing.id, version));
      if (retry || reindex) {
        await enqueueDocument(deps, { projectId: project.id, documentId: existing.id, version });
        queued++;
      }
      continue;
    }
    const type = detectFileType(new Uint8Array(bytes.subarray(0, 65536)), name);
    if (!type) throw new Error(`Unsupported sample file: ${name}`);
    const id = uuidV7();
    const storageKey = storageKeys.document(project.id, id, 1);
    // putFile moves its input, so hand it a copy; the mounted samples stay untouched.
    const dir = await mkdtemp(join(tmpdir(), 'askdocs-sample-'));
    await copyFile(path, join(dir, 'file'));
    await deps.storage.putFile(storageKey, join(dir, 'file'));
    await rm(dir, { recursive: true, force: true });
    await docs.create({
      id,
      projectId: project.id,
      filename: name,
      mimeType: type.mimeType,
      sizeBytes: bytes.length,
      sha256,
      storageKey,
      latestVersion: 1,
    });
    await enqueueDocument(deps, { projectId: project.id, documentId: id, version: 1 });
    queued++;
  }
  return { queued };
}

/**
 * Asks OpenRouter whether it accepts the key (a free call). "unknown" when OpenRouter cannot be reached or
 * answers with anything but 200, 401 or 403, so a network problem is never reported as a bad key.
 */
export async function checkOpenRouterKey(
  key: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<'ok' | 'rejected' | 'unknown'> {
  if (!key) return 'rejected';
  try {
    const res = await fetchImpl('https://openrouter.ai/api/v1/key', {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401 || res.status === 403) return 'rejected';
    return res.ok ? 'ok' : 'unknown';
  } catch {
    return 'unknown';
  }
}

export interface WaitOptions {
  timeoutMs?: number;
  intervalMs?: number;
  log?: (line: string) => void;
  /** Whether OpenRouter accepts the configured key; asked only with real models. */
  checkKey?: () => Promise<'ok' | 'rejected' | 'unknown'>;
}

/** Waits until every sample document is ready. On failure, says why in plain words (never the key itself). */
export async function waitForSamples(
  deps: AppDeps,
  opts: WaitOptions = {},
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { timeoutMs = 15 * 60_000, intervalMs = 2000, log = console.log } = opts;
  const checkKey = opts.checkKey ?? (() => checkOpenRouterKey(deps.env.OPENROUTER_API_KEY));
  const live = deps.ai.provider !== 'fake';
  const docs = documentRepo(deps.db);
  const project = await sampleProject(deps);
  // A rejected key fails every document, after several retries; say so at once instead.
  if (live && (await checkKey()) === 'rejected') return { ok: false, message: KEY_REJECTED };
  const started = Date.now();
  let last = '';
  for (;;) {
    const rows = await docs.listForProject(project.id);
    const failed = rows.filter((d) => d.status === 'failed');
    if (failed.length) {
      if (live && (await checkKey()) === 'rejected') return { ok: false, message: KEY_REJECTED };
      return {
        ok: false,
        message: `Sample documents failed: ${failed.map((d) => `${d.filename} (${d.errorMessage})`).join(', ')}. Run the command again to retry them.`,
      };
    }
    const ready = rows.filter((d) => d.status === 'ready').length;
    const line = `${ready} of ${rows.length} sample documents ready`;
    if (line !== last) log(line);
    last = line;
    if (rows.length > 0 && ready === rows.length) return { ok: true };
    if (Date.now() - started > timeoutMs)
      return { ok: false, message: 'Timed out waiting for the sample documents.' };
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
