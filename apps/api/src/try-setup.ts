// One-shot steps for docker-compose.try.yml (local trial only; refuses to run in production).
//   node apps/api/src/try-setup.ts load   demo owner, a project with the sample documents, queued for processing
//   node apps/api/src/try-setup.ts wait   waits until every sample document is ready to answer questions
// Sample documents come from SAMPLES_DIR (the clone's evals/corpus, mounted read-only).
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEMO_LOGIN } from '@askdocs/contracts';
import { detectFileType, uuidV7 } from '@askdocs/core';
import { documentRepo } from '@askdocs/db';
import { storageKeys } from '@askdocs/storage';
import { createDeps } from './deps.ts';
import { enqueueDocument } from './routes/documents.ts';

const { email: EMAIL, password: PASSWORD } = DEMO_LOGIN;
const PROJECT = 'Fernhollow Cloud (sample documents)';
const WAIT_MS = 15 * 60_000;

const deps = createDeps();
if (deps.env.NODE_ENV === 'production') {
  console.error('Refusing to load the trial setup in production.');
  process.exit(1);
}
const mode = process.argv[2];
const samplesDir = process.env.SAMPLES_DIR ?? '/samples';
const docs = documentRepo(deps.db);

async function sampleProject() {
  if (!(await deps.db.user.findUnique({ where: { email: EMAIL } })))
    await deps.auth.api.signUpEmail({ body: { email: EMAIL, password: PASSWORD, name: 'Demo Owner' } });
  const owner = await deps.db.user.findUniqueOrThrow({ where: { email: EMAIL } });
  return (
    (await deps.db.project.findFirst({ where: { ownerId: owner.id, name: PROJECT, deletedAt: null } })) ??
    (await deps.db.project.create({
      data: {
        ownerId: owner.id,
        name: PROJECT,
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

async function load() {
  const project = await sampleProject();
  await deps.search.ensureCollection();
  let queued = 0;
  for (const name of (await readdir(samplesDir)).sort()) {
    const path = join(samplesDir, name);
    const bytes = await readFile(path);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const existing = await docs.findBySha(project.id, sha256);
    if (existing) {
      // Processed before, but not in the search index now in use (for example after adding an OpenRouter
      // key, which switches to real embeddings): process it again, like a re-upload would.
      const version = existing.latestVersion;
      if (
        existing.status === 'ready' &&
        (await deps.search.countPoints(project.id, existing.id)) === 0 &&
        (await docs.requeueReady(project.id, existing.id, version))
      ) {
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
  console.log(`Sample project ready to process: ${queued} document(s) queued.`);
}

async function wait() {
  const project = await sampleProject();
  const started = Date.now();
  let last = '';
  for (;;) {
    const rows = await docs.listForProject(project.id);
    const failed = rows.filter((d) => d.status === 'failed');
    if (failed.length) {
      console.error(
        `Sample documents failed: ${failed.map((d) => `${d.filename} (${d.errorMessage})`).join(', ')}`,
      );
      process.exit(1);
    }
    const ready = rows.filter((d) => d.status === 'ready').length;
    const line = `${ready} of ${rows.length} sample documents ready`;
    if (line !== last) console.log(line);
    last = line;
    if (rows.length > 0 && ready === rows.length) break;
    if (Date.now() - started > WAIT_MS) {
      console.error('Timed out waiting for the sample documents.');
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  console.log(`Ready. Open ${deps.env.APP_URL} and sign in as ${EMAIL} / ${PASSWORD} (local trial only).`);
}

if (mode === 'load') await load();
else if (mode === 'wait') await wait();
else {
  console.error('Usage: node apps/api/src/try-setup.ts load|wait');
  process.exit(2);
}
await deps.close();
