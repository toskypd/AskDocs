// One-shot steps for docker-compose.try.yml (local trial only; refuses to run in production).
//   node apps/api/src/try-setup.ts load   demo owner, a project with the sample documents, queued for processing
//   node apps/api/src/try-setup.ts wait   waits until every sample document is ready to answer questions
// Sample documents come from SAMPLES_DIR (the clone's evals/corpus, mounted read-only).
import { DEMO_LOGIN } from '@askdocs/contracts';
import { createDeps } from './deps.ts';
import { loadSamples, waitForSamples } from './try-samples.ts';

const deps = createDeps();
if (deps.env.NODE_ENV === 'production') {
  console.error('Refusing to load the trial setup in production.');
  process.exit(1);
}
const mode = process.argv[2];

if (mode === 'load') {
  const { queued } = await loadSamples(deps, process.env.SAMPLES_DIR ?? '/samples');
  console.log(`Sample project ready to process: ${queued} document(s) queued.`);
} else if (mode === 'wait') {
  const result = await waitForSamples(deps);
  if (!result.ok) {
    console.error(result.message);
    await deps.close();
    process.exit(1);
  }
  const { email, password } = DEMO_LOGIN;
  console.log(`Ready. Open ${deps.env.APP_URL} and sign in as ${email} / ${password} (local trial only).`);
} else {
  console.error('Usage: node apps/api/src/try-setup.ts load|wait');
  process.exit(2);
}
await deps.close();
