// Smoke test against a running deployment. Two modes:
// - default: uses the test-only login (needs E2E_TEST_LOGIN=true), creates a project, uploads a file,
//   waits for it to be ready, asks through the API key, and checks the widget script;
// - with SMOKE_SK_KEY set: only asks a question with that secret key (for real production).
// Usage: node scripts/smoke.ts https://chat.example.com
const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
let cookie = '';
const step = (name: string) => console.log(`✓ ${name}`);
function fail(msg: string): never {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

async function call(path: string, init: RequestInit = {}) {
  const res = await fetch(base + path, {
    ...init,
    headers: { cookie, origin: base, ...(init.headers ?? {}) },
  });
  const set = res.headers.getSetCookie().map((c) => c.split(';')[0]);
  if (set.length) cookie = [...cookie.split('; ').filter(Boolean), ...set].join('; ');
  return res;
}

async function ask(key: string, question: string) {
  const res = await fetch(`${base}/v1/chat`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ question, stream: false }),
  });
  const body = (await res.json()) as {
    answer?: string;
    sources?: { document: string }[];
    error?: { message: string };
  };
  if (!res.ok) fail(`chat failed: ${res.status} ${body.error?.message}`);
  return body;
}

const login = await fetch(`${base}/login`);
if (!login.ok) fail(`admin panel: ${login.status}`);
step('admin panel serves the sign-in page');

const widget = await fetch(`${base}/widget.js`);
if (!widget.ok || !(await widget.text()).includes('askdocs')) fail(`widget.js: ${widget.status}`);
step('widget.js is served');

if (process.env.SMOKE_SK_KEY) {
  const a = await ask(process.env.SMOKE_SK_KEY, process.env.SMOKE_QUESTION ?? 'What can you help me with?');
  step(`chat answered (${a.answer?.length} characters, ${a.sources?.length} sources)`);
  process.exit(0);
}

if (
  !(
    await call('/v1/test-login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `smoke-${Date.now()}@example.com` }),
    })
  ).ok
) {
  fail('test login is not enabled (set E2E_TEST_LOGIN=true, never in production) or SMOKE_SK_KEY');
}
step('signed in');
const { project } = (await (
  await call('/v1/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Smoke test' }),
  })
).json()) as { project: { id: string } };
step('project created');

const form = new FormData();
form.append(
  'file',
  new Blob(['Refunds on the Pro plan are available within 30 days of purchase.']),
  'refunds.txt',
);
const up = await call(`/v1/projects/${project.id}/documents`, { method: 'POST', body: form });
if (up.status !== 202) fail(`upload: ${up.status}`);
const { document } = (await up.json()) as { document: { id: string } };
step('document uploaded');

const deadline = Date.now() + 120_000;
let status = '';
while (Date.now() < deadline) {
  status = (
    (await (await call(`/v1/projects/${project.id}/documents/${document.id}`)).json()) as {
      document: { status: string };
    }
  ).document.status;
  if (status === 'ready' || status === 'failed') break;
  await new Promise((r) => setTimeout(r, 1000));
}
if (status !== 'ready') fail(`document status: ${status}`);
step('document processed to ready');

const { key } = (await (
  await call(`/v1/projects/${project.id}/keys`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'secret' }),
  })
).json()) as { key: { secret: string } };
const answer = await ask(key.secret, 'How long are refunds available on the Pro plan?');
if (!answer.answer?.includes('30 days') || answer.sources?.[0]?.document !== 'refunds.txt')
  fail(`unexpected answer: ${JSON.stringify(answer)}`);
step('chat answered with the right source');

await call(`/v1/projects/${project.id}`, { method: 'DELETE' });
step('project deleted');
console.log('Smoke test passed.');
