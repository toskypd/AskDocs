// Checks a running docker-compose.try.yml stack end to end, the way a visitor uses it: signs in as the demo
// owner, finds the sample project, asks one question in Test chat and expects an answer with a source.
//   node scripts/try-check.ts [admin panel URL] [--expect-not-found]      (default http://localhost:3000)
// --expect-not-found also asks a question the documents do not cover and requires the "not found" reply.
// Runs with Node 24 on the host, or inside the server image on the compose network (CI does that).
const args = process.argv.slice(2);
const base = (args.find((a) => !a.startsWith('--')) ?? 'http://localhost:3000').replace(/\/$/, '');
const expectNotFound = args.includes('--expect-not-found');
// APP_URL in the compose file (http://localhost:$WEB_PORT); owner writes must come from it.
const origin = process.env.APP_URL ?? 'http://localhost:3000';
const QUESTION = 'How much does the Team plan cost per month?';
const OFF_TOPIC = 'Do you integrate with Shopify?';
const started = performance.now();

function fail(message: string): never {
  console.error(`try-check FAILED: ${message}`);
  process.exit(1);
}

const signIn = await fetch(`${base}/api/auth/sign-in/email`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin },
  body: JSON.stringify({ email: 'demo@example.com', password: 'demo-password' }),
});
if (!signIn.ok) fail(`sign-in returned ${signIn.status}`);
const cookie = signIn.headers
  .getSetCookie()
  .map((c) => c.split(';')[0])
  .join('; ');
const headers = { cookie, origin };

const methods = (await (await fetch(`${base}/v1/auth-methods`)).json()) as { offline?: boolean };
const { projects } = (await (await fetch(`${base}/v1/projects`, { headers })).json()) as {
  projects: { id: string; name: string }[];
};
const project = projects.find((p) => p.name.startsWith('Fernhollow Cloud'));
if (!project) fail('the sample project is missing');

const { documents } = (await (
  await fetch(`${base}/v1/projects/${project.id}/documents`, { headers })
).json()) as {
  documents: { filename: string; status: string }[];
};
const notReady = documents.filter((d) => d.status !== 'ready');
if (documents.length !== 10 || notReady.length)
  fail(`documents: ${documents.length}, not ready: ${notReady.length}`);

async function ask(question: string) {
  const chat = await fetch(`${base}/v1/projects/${project?.id}/chat`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ question }),
  });
  if (!chat.ok) fail(`chat returned ${chat.status}`);
  const events = (await chat.text())
    .split('\n\n')
    .map((block) => ({
      event: /^event: (.*)$/m.exec(block)?.[1],
      data: /^data: (.*)$/m.exec(block)?.[1],
    }))
    .filter((e) => e.event && e.data)
    .map((e) => ({ event: e.event as string, data: JSON.parse(e.data as string) }));
  return {
    answer: events
      .filter((e) => e.event === 'delta')
      .map((e) => e.data.text)
      .join(''),
    sources: (events.find((e) => e.event === 'sources')?.data.sources ?? []) as {
      document: string;
      page: number | null;
    }[],
    done: events.find((e) => e.event === 'done')?.data as { answerable?: boolean } | undefined,
    last: events.at(-1),
  };
}

const { answer, sources, done, last } = await ask(QUESTION);
if (!done?.answerable || sources.length === 0) fail(`no sourced answer: ${JSON.stringify(last)}`);

console.log(`Mode: ${methods.offline ? 'offline (quoted passages, not AI-written)' : 'real models'}`);
console.log(`Documents ready: ${documents.length}`);
console.log(`Q: ${QUESTION}`);
console.log(`A: ${answer}`);
console.log(`Sources: ${sources.map((s) => `${s.document}${s.page ? `, page ${s.page}` : ''}`).join('; ')}`);
if (expectNotFound) {
  const off = await ask(OFF_TOPIC);
  console.log(`Q: ${OFF_TOPIC}`);
  console.log(`A: ${off.answer}`);
  if (off.done?.answerable !== false || off.sources.length)
    fail(`expected "not found": ${JSON.stringify(off.last)}`);
}
console.log(`try-check passed in ${((performance.now() - started) / 1000).toFixed(1)} s`);
