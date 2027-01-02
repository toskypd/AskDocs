import { createFakeChatModel } from '@askdocs/ai';
import { DEMO_LOGIN } from '@askdocs/contracts';
import { STALE_RESERVATION_MS } from '@askdocs/core';
import { usageRepo } from '@askdocs/db';
import { answerText, readSse } from '@askdocs/testkit';
import { MockEmbeddingModelV4, MockLanguageModelV4 } from 'ai/test';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startStack } from './stack.ts';

let stack: Awaited<ReturnType<typeof startStack>>;
let projectA: string;
let projectB: string;
let skA: string;
let skB: string;
const SITE = 'https://shop.example.com';
const originalModels = () => [{ id: 'fake-chat', model: createFakeChatModel() }];

async function key(projectId: string, kind: 'publishable' | 'secret') {
  return (await stack.owner.request('POST', `/v1/projects/${projectId}/keys`, { kind })).json.key
    .secret as string;
}

async function ask(
  apiKey: string,
  question: string,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  return fetch(`${stack.baseUrl}/v1/chat`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ question, ...extra }),
  });
}

async function askJson(
  apiKey: string,
  question: string,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  const res = await ask(apiKey, question, { stream: false, ...extra }, headers);
  return { status: res.status, json: (await res.json()) as any };
}

beforeAll(async () => {
  stack = await startStack();
  // Two projects with deliberately similar documents; only the details differ.
  projectA = await stack.createProject('Alpha');
  projectB = await stack.createProject('Beta');
  const docs: [string, string, string][] = [
    [
      projectA,
      'alpha-billing.md',
      '# Refunds\n\nAlpha refunds on the Pro plan are available within 30 days of purchase.\n\n# Withdrawals\n\nTo withdraw money from your Alpha wallet, open Payments and choose Withdraw. Withdrawals arrive in 2 business days.',
    ],
    [
      projectA,
      'alpha-errors.md',
      '# Error codes\n\nERR-4012 means the upload exceeded the 50 MB size limit.\n\nERR-5001 means the server is busy; try again later.',
    ],
    [
      projectA,
      'alpha-plans.md',
      '# Plans\n\nThe Pro plan costs 29 dollars per month and includes 5 seats.\n\nThe Starter plan costs 9 dollars per month.',
    ],
    [
      projectB,
      'beta-billing.md',
      '# Refunds\n\nBeta refunds on the Pro plan are available within 14 days of purchase.\n\n# Withdrawals\n\nTo withdraw money from your Beta wallet, contact support.',
    ],
    [projectB, 'beta-errors.md', '# Error codes\n\nERR-4013 means the upload exceeded the 20 MB size limit.'],
  ];
  for (const [p, name, text] of docs) {
    const up = await stack.upload(p, name, text);
    await stack.waitFor(p, up.json.document.id, ['ready']);
  }
  skA = await key(projectA, 'secret');
  skB = await key(projectB, 'secret');
}, 300_000);
afterAll(async () => stack?.stop());
beforeEach(() => {
  stack.deps.ai.chatModels = originalModels();
});

describe('chat API', () => {
  it('streams start, deltas, cited sources and done', async () => {
    const res = await ask(skA, 'How long do Pro plan refunds take?');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const events = await readSse(res);
    expect(events[0]?.event).toBe('start');
    expect(events.filter((e) => e.event === 'delta').length).toBeGreaterThan(3);
    expect(answerText(events)).toContain('30 days');
    expect(answerText(events)).toContain('[1]');
    const sources = events.find((e) => e.event === 'sources')?.data.sources;
    expect(sources).toEqual([expect.objectContaining({ number: 1, document: 'alpha-billing.md' })]);
    expect(events.at(-1)).toEqual({ event: 'done', data: { answerable: true } });
    expect(events.findIndex((e) => e.event === 'sources')).toBeGreaterThan(
      events.findLastIndex((e) => e.event === 'delta'),
    );
  });

  it('test 1: project A never sees project B, in dense, keyword and hybrid search', async () => {
    const { embedTexts } = await import('@askdocs/ai');
    const bChunks = new Set(
      (await stack.deps.db.chunk.findMany({ where: { projectId: projectB } })).map((c) => c.id),
    );
    for (const q of [
      'Beta refunds 14 days',
      'ERR-4013 20 MB',
      'withdraw money Beta wallet contact support',
    ]) {
      const [dense] = (await embedTexts(stack.deps.ai, [q])).embeddings;
      for (const mode of ['dense', 'keyword', 'hybrid'] as const) {
        const hits = await stack.deps.search.search(projectA, { dense: dense as number[], text: q, mode });
        expect(hits.length, `${mode} "${q}"`).toBeGreaterThan(0);
        expect(
          hits.filter((h) => bChunks.has(h.chunkId)),
          `${mode} "${q}"`,
        ).toEqual([]);
      }
    }
    const { json } = await askJson(skA, 'What does ERR-4013 mean?');
    expect(JSON.stringify(json)).not.toMatch(/beta|ERR-4013 means|20 MB/i);
    const b = await askJson(skB, 'How long do Pro plan refunds take?');
    expect(b.json.answer).toContain('14 days');
    expect(b.json.sources.map((s: any) => s.document)).toEqual(['beta-billing.md']);
  });

  it('test 8: an exact code finds the right source', async () => {
    const { json } = await askJson(skA, 'What is ERR-4012?');
    expect(json.answerable).toBe(true);
    expect(json.answer).toContain('50 MB');
    expect(json.sources[0].document).toBe('alpha-errors.md');
  });

  it('test 9: "How do I withdraw my money?" is answered normally', async () => {
    const { json } = await askJson(skA, 'How do I withdraw my money?');
    expect(json.answerable).toBe(true);
    expect(json.answer).toMatch(/Withdraw/);
    expect(json.sources[0].document).toBe('alpha-billing.md');
  });

  it('says "not found" honestly for off-topic questions, and that still counts', async () => {
    const before = (await stack.owner.request('GET', `/v1/projects/${projectA}/usage`)).json.usage.questions;
    const { json } = await askJson(skA, 'What is the capital of France?');
    expect(json.answerable).toBe(false);
    expect(json.answer).toMatch(/couldn't find/);
    expect(json.sources).toEqual([]);
    const after = (await stack.owner.request('GET', `/v1/projects/${projectA}/usage`)).json.usage.questions;
    expect(after).toBe(before + 1);
  });

  it('answers greetings without search and for free', async () => {
    const before = await stack.deps.db.usageRecord.count({ where: { projectId: projectA } });
    const { json } = await askJson(skA, 'hi!');
    expect(json.answer).toMatch(/^Hi!/);
    expect(await stack.deps.db.usageRecord.count({ where: { projectId: projectA } })).toBe(before);
  });

  it('turns a model NO_ANSWER into the not-found message without showing NO_ANSWER', async () => {
    stack.deps.ai.chatModels = [{ id: 'says-no', model: textModel(['NO', '_ANS', 'WER']) }];
    const res = await ask(skA, 'How long do Pro plan refunds take?');
    const events = await readSse(res);
    expect(answerText(events)).not.toContain('NO_ANSWER');
    expect(answerText(events)).toMatch(/couldn't find/);
    expect(events.at(-1)?.data).toEqual({ answerable: false });
  });

  it('removes citation numbers that match no source', async () => {
    stack.deps.ai.chatModels = [
      { id: 'bad-cite', model: textModel(['Refunds take 30 days [1]', ' and more [9].']) },
    ];
    const { json } = await askJson(skA, 'How long do Pro plan refunds take?');
    expect(json.answer).toBe('Refunds take 30 days [1] and more.');
    expect(json.sources).toHaveLength(1);
  });

  it('flags an answer that cites no source as uncited, keeps its text, and counts it', async () => {
    stack.deps.ai.chatModels = [{ id: 'no-cite', model: textModel(['Refunds take', ' 30 days.']) }];
    const events = await readSse(await ask(skA, 'How long do Pro plan refunds take?'));
    expect(answerText(events)).toBe('Refunds take 30 days.');
    expect(events.find((e) => e.event === 'sources')?.data.sources).toEqual([]);
    expect(events.at(-1)).toEqual({ event: 'done', data: { answerable: true, uncited: true } });
    const { json } = await askJson(skA, 'How long do Pro plan refunds take?');
    expect(json).toMatchObject({
      answer: 'Refunds take 30 days.',
      answerable: true,
      uncited: true,
      sources: [],
    });
    expect(stack.deps.metrics.registry.render()).toMatch(/askdocs_chat_answers_total\{outcome="uncited"\} 2/);
  });

  it('never flags greetings, thanks, "not found" or cited answers as uncited', async () => {
    for (const question of ['hi!', 'thanks!']) {
      const events = await readSse(await ask(skA, question));
      expect(events.at(-1)).toEqual({ event: 'done', data: { answerable: true } });
    }
    const notFound = await readSse(await ask(skA, 'Do you sell submarines?'));
    expect(notFound.at(-1)).toEqual({ event: 'done', data: { answerable: false } });
    const cited = await readSse(await ask(skA, 'How long do Pro plan refunds take?'));
    expect(cited.at(-1)).toEqual({ event: 'done', data: { answerable: true } });
    const { json } = await askJson(skA, 'How long do Pro plan refunds take?');
    expect(json).not.toHaveProperty('uncited');
  });

  it('labels HTTP metrics by route template, and anything unrouted as "unmatched"', async () => {
    const owner = stack.owner;
    expect((await owner.request('GET', `/v1/projects/${projectA}/documents`)).status).toBe(200);
    expect((await owner.request('GET', `/v1/projects/${projectA}`)).status).toBe(200);
    expect((await owner.request('GET', `/v1/projects/${projectA}/no-such-page`)).status).toBe(404);
    expect((await fetch(`${stack.baseUrl}/wp-login.php`)).status).toBe(404);
    expect((await fetch(`${stack.baseUrl}/.env?x=1`)).status).toBe(404);
    const routes = stack.deps.metrics.registry
      .render()
      .split('\n')
      .filter((l) => l.startsWith('askdocs_http_requests_total{'))
      .map((l) => /route="([^"]*)"/.exec(l)?.[1]);
    expect(routes).toContain('/v1/projects/:id/documents');
    expect(routes).toContain('/v1/projects/:id');
    expect(routes).toContain('/v1/chat');
    expect(routes).toContain('unmatched');
    // Only templates: no ids, no made-up paths, so a scanner cannot create new series.
    for (const route of routes) expect(route === 'unmatched' || /^\/[\w/:*-]*$/.test(route ?? '')).toBe(true);
    expect(routes.join(' ')).not.toMatch(/wp-login|\.env|no-such-page/);
    expect(routes.join(' ')).not.toContain(projectA);
  });

  it('falls back to a backup model when the main one fails before the first word', async () => {
    stack.deps.ai.chatModels = [
      { id: 'broken', model: failingModel() },
      { id: 'backup', model: createFakeChatModel() },
    ];
    const { status, json } = await askJson(skA, 'How long do Pro plan refunds take?');
    expect(status).toBe(200);
    expect(json.answer).toContain('30 days');
  });

  it('test 5: a failed LLM call releases the reserved question', async () => {
    stack.deps.ai.chatModels = [{ id: 'broken', model: failingModel() }];
    const res = await ask(
      skA,
      'How long do Pro plan refunds take?',
      {},
      { 'x-request-id': 'release-test-0001' },
    );
    const events = await readSse(res);
    expect(events.at(-1)).toMatchObject({ event: 'error', data: { code: 'AI_UNAVAILABLE' } });
    const record = await stack.deps.db.usageRecord.findUniqueOrThrow({
      where: { requestId: `${projectA}:release-test-0001` },
    });
    expect(record.state).toBe('released');
    const msg = await stack.deps.db.message.findFirstOrThrow({ where: { id: events[0]?.data.messageId } });
    expect(msg.status).toBe('failed');
  });

  it('test 6: closing the connection stops the LLM call', async () => {
    let produced = 0;
    let sawAbort = false;
    stack.deps.ai.chatModels = [
      {
        id: 'slow',
        model: slowModel(
          () => produced++,
          () => (sawAbort = true),
        ),
      },
    ];
    const ac = new AbortController();
    const res = await fetch(`${stack.baseUrl}/v1/chat`, {
      method: 'POST',
      headers: { authorization: `Bearer ${skA}`, 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'How long do Pro plan refunds take?' }),
      signal: ac.signal,
    });
    let messageId = '';
    await readSse(res, (e, all) => {
      if (e.event === 'start') messageId = e.data.messageId;
      if (all.filter((x) => x.event === 'delta').length >= 3) {
        ac.abort();
        return false;
      }
      return undefined;
    }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 1500));
    const atCheck = produced;
    await new Promise((r) => setTimeout(r, 1000));
    expect(sawAbort).toBe(true);
    expect(produced).toBe(atCheck);
    expect(produced).toBeLessThan(20);
    const msg = await stack.deps.db.message.findFirstOrThrow({ where: { id: messageId } });
    expect(msg.status).toBe('cancelled');
  });

  it('a hung question embedding times out with AI_UNAVAILABLE and releases the reserved question', async () => {
    const original = stack.deps.ai.embedding;
    const embed = hangingEmbedding();
    stack.deps.ai.embedding = { ...original, model: embed.model };
    try {
      const started = performance.now();
      const res = await ask(
        skA,
        'Embedding timeout: how long do Pro plan refunds take?',
        {},
        { 'x-request-id': 'embed-timeout-0001' },
      );
      const events = await readSse(res);
      expect(events.at(-1)).toMatchObject({ event: 'error', data: { code: 'AI_UNAVAILABLE' } });
      expect(embed.aborted()).toBe(true);
      expect(performance.now() - started).toBeLessThan(20_000);
      const record = await stack.deps.db.usageRecord.findUniqueOrThrow({
        where: { requestId: `${projectA}:embed-timeout-0001` },
      });
      expect(record.state).toBe('released');
    } finally {
      stack.deps.ai.embedding = original;
    }
  }, 40_000);

  it('closing the connection cancels the question embedding', async () => {
    const original = stack.deps.ai.embedding;
    const embed = hangingEmbedding();
    stack.deps.ai.embedding = { ...original, model: embed.model };
    try {
      const ac = new AbortController();
      const res = await fetch(`${stack.baseUrl}/v1/chat`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${skA}`,
          'content-type': 'application/json',
          'x-request-id': 'embed-cancel-0001',
        },
        body: JSON.stringify({ question: 'Embedding cancel: how long do Pro plan refunds take?' }),
        signal: ac.signal,
      });
      let messageId = '';
      await readSse(res, (e) => {
        if (e.event !== 'start') return undefined;
        messageId = e.data.messageId;
        ac.abort();
        return false;
      }).catch(() => undefined);
      await expect.poll(() => embed.aborted(), { timeout: 3_000 }).toBe(true);
      await expect
        .poll(async () => (await stack.deps.db.message.findUnique({ where: { id: messageId } }))?.status)
        .toBe('cancelled');
      const record = await stack.deps.db.usageRecord.findUniqueOrThrow({
        where: { requestId: `${projectA}:embed-cancel-0001` },
      });
      expect(record.state).toBe('released');
    } finally {
      stack.deps.ai.embedding = original;
    }
  });

  it('test 4: 20 parallel questions with 5 left: exactly 5 succeed', async () => {
    const p = await stack.createProject('Quota');
    const up = await stack.upload(p, 'q.md', '# Hours\n\nThe shop opens at 9am on weekdays.');
    await stack.waitFor(p, up.json.document.id, ['ready']);
    const sk = await key(p, 'secret');
    await stack.owner.request('PATCH', `/v1/projects/${p}`, { monthlyQuestionLimit: 5 });
    const results = await Promise.all(
      Array.from({ length: 20 }, () => askJson(sk, 'When does the shop open?')),
    );
    const ok = results.filter((r) => r.status === 200);
    const limited = results.filter((r) => r.status === 429);
    expect(ok).toHaveLength(5);
    expect(limited).toHaveLength(15);
    expect(limited[0]?.json.error.code).toBe('QUOTA_EXCEEDED');
    expect(await stack.deps.db.usageRecord.count({ where: { projectId: p, state: 'charged' } })).toBe(5);
  });

  it('a released request retried later still respects the monthly limit', async () => {
    const p = await stack.createProject('Quota retry');
    const usage = usageRepo(stack.deps.db, { staleReservationMs: STALE_RESERVATION_MS });
    expect(await usage.reserve(p, `${p}:first`, 1)).toEqual({ ok: true });
    await usage.release(`${p}:first`);
    expect(await usage.reserve(p, `${p}:second`, 1)).toEqual({ ok: true });
    // The first request is retried while the only slot is taken: refused, not over the limit.
    expect(await usage.reserve(p, `${p}:first`, 1)).toEqual({ ok: false, reason: 'limit' });
    await usage.release(`${p}:second`);
    expect(await usage.reserve(p, `${p}:first`, 1)).toEqual({ ok: true });
  });

  it('a reservation left by a crash stops counting once it is older than the longest request', async () => {
    const p = await stack.createProject('Quota crash');
    const usage = usageRepo(stack.deps.db, { staleReservationMs: STALE_RESERVATION_MS });
    const t0 = new Date();
    const later = (ms: number) => new Date(t0.getTime() + ms);
    // The API crashed after reserving: the record is never charged or released.
    expect(await usage.reserve(p, `${p}:crashed`, 1, t0)).toEqual({ ok: true });
    // While a request could still be running, the reservation holds the slot.
    expect(await usage.reserve(p, `${p}:soon`, 1, later(STALE_RESERVATION_MS - 1_000))).toEqual({
      ok: false,
      reason: 'limit',
    });
    // Past the longest possible request, it no longer counts, but the record is left as it is.
    expect(await usage.reserve(p, `${p}:later`, 1, later(STALE_RESERVATION_MS + 1_000))).toEqual({
      ok: true,
    });
    const crashed = await stack.deps.db.usageRecord.findUniqueOrThrow({
      where: { requestId: `${p}:crashed` },
    });
    expect(crashed.state).toBe('reserved');
  });

  it('a retried request is aged from its latest reservation, not from when it was first made', async () => {
    const p = await stack.createProject('Quota retry age');
    const usage = usageRepo(stack.deps.db, { staleReservationMs: STALE_RESERVATION_MS });
    const t0 = new Date();
    const later = (ms: number) => new Date(t0.getTime() + ms);
    expect(await usage.reserve(p, `${p}:retry`, 1, t0)).toEqual({ ok: true });
    await usage.release(`${p}:retry`);
    // Retried long after it was first made: it reuses the old record and is in flight again.
    const retriedAt = STALE_RESERVATION_MS * 3;
    expect(await usage.reserve(p, `${p}:retry`, 1, later(retriedAt))).toEqual({ ok: true });
    expect(await usage.reserve(p, `${p}:other`, 1, later(retriedAt + 1_000))).toEqual({
      ok: false,
      reason: 'limit',
    });
  });

  it('a request id that is in progress or already answered cannot be used again', async () => {
    const p = await stack.createProject('Quota duplicate');
    const usage = usageRepo(stack.deps.db, { staleReservationMs: STALE_RESERVATION_MS });
    expect(await usage.reserve(p, `${p}:dup`, 100)).toEqual({ ok: true });
    expect(await usage.reserve(p, `${p}:dup`, 100)).toEqual({ ok: false, reason: 'duplicate' });
    await usage.charge(`${p}:dup`);
    expect(await usage.reserve(p, `${p}:dup`, 100)).toEqual({ ok: false, reason: 'duplicate' });
  });

  it('reusing an answered request id is refused, so it cannot buy free answers', async () => {
    const headers = { 'x-request-id': 'idempotent-retry-01' };
    const first = await askJson(skA, 'Duplicate check: how long do Pro plan refunds take?', {}, headers);
    expect(first.status).toBe(200);
    for (let i = 0; i < 3; i++) {
      const again = await askJson(skA, 'Duplicate check: how long do Pro plan refunds take?', {}, headers);
      expect(again.status).toBe(409);
      expect(again.json.error.code).toBe('DUPLICATE_REQUEST');
    }
    expect(
      await stack.deps.db.usageRecord.count({ where: { requestId: `${projectA}:idempotent-retry-01` } }),
    ).toBe(1);
    // Only the first request reached the model: one assistant answer saved for that question.
    expect(
      await stack.deps.db.message.count({
        where: {
          role: 'user',
          content: 'Duplicate check: how long do Pro plan refunds take?',
          conversation: { projectId: projectA },
        },
      }),
    ).toBe(1);
  });

  it('test 12: a revoked key stops working at once', async () => {
    const created = (await stack.owner.request('POST', `/v1/projects/${projectA}/keys`, { kind: 'secret' }))
      .json.key;
    expect((await askJson(created.secret, 'hi')).status).toBe(200);
    await stack.owner.request('DELETE', `/v1/projects/${projectA}/keys/${created.id}`);
    const after = await askJson(created.secret, 'hi');
    expect(after.status).toBe(401);
    expect(after.json.error.code).toBe('INVALID_API_KEY');
  });

  it('enforces key kinds and allowed websites', async () => {
    const pk = await key(projectA, 'publishable');
    expect((await askJson(pk, 'hi')).json.error.code).toBe('ORIGIN_NOT_ALLOWED');
    expect((await askJson(pk, 'hi', {}, { origin: SITE })).status).toBe(403);
    await stack.owner.request('PATCH', `/v1/projects/${projectA}`, { allowedOrigins: [SITE] });
    const allowed = await ask(pk, 'hi', { stream: false }, { origin: SITE });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-origin')).toBe(SITE);
    expect((await askJson(pk, 'hi', {}, { origin: 'https://evil.example' })).status).toBe(403);
    const skInBrowser = await askJson(skA, 'hi', {}, { origin: SITE });
    expect(skInBrowser.status).toBe(403);
    expect(skInBrowser.json.error.code).toBe('SECRET_KEY_IN_BROWSER');
    expect((await askJson('pk_live_notarealkeynotarealkeynotarealk', 'hi')).status).toBe(401);
    const inUrl = await fetch(`${stack.baseUrl}/v1/chat?key=${skA}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"question":"hi"}',
    });
    expect(inUrl.status).toBe(401);
    const preflight = await fetch(`${stack.baseUrl}/v1/chat`, {
      method: 'OPTIONS',
      headers: { origin: SITE },
    });
    expect(preflight.status).toBe(204);
    // Owner routes never answer cross-origin preflights.
    const ownerPreflight = await fetch(`${stack.baseUrl}/v1/projects`, {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example' },
    });
    expect(ownerPreflight.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('returns widget config, records feedback, and lists unanswered conversations', async () => {
    const config = await fetch(`${stack.baseUrl}/v1/widget/config`, {
      headers: { authorization: `Bearer ${skA}` },
    });
    expect(await config.json()).toMatchObject({ assistantName: 'Assistant' });

    const { json } = await askJson(skA, 'Do you sell gift cards?');
    expect(json.answerable).toBe(false);
    const fb = await fetch(`${stack.baseUrl}/v1/messages/${json.messageId}/feedback`, {
      method: 'POST',
      headers: { authorization: `Bearer ${skA}`, 'content-type': 'application/json' },
      body: JSON.stringify({ rating: 'down', comment: 'Need this' }),
    });
    expect(fb.status).toBe(204);
    const notMine = await fetch(`${stack.baseUrl}/v1/messages/${json.messageId}/feedback`, {
      method: 'POST',
      headers: { authorization: `Bearer ${skB}`, 'content-type': 'application/json' },
      body: JSON.stringify({ rating: 'up' }),
    });
    expect(notMine.status).toBe(404);

    const list = await stack.owner.request('GET', `/v1/projects/${projectA}/conversations?unanswered=true`);
    const convo = list.json.conversations.find((c: any) => c.id === json.conversationId);
    expect(convo.messages.map((m: any) => m.role)).toEqual(['user', 'assistant']);
    expect(convo.messages[1]).toMatchObject({
      answerable: false,
      feedback: { rating: 'down', comment: 'Need this' },
    });
    expect(
      list.json.conversations.every((c: any) => c.messages.some((m: any) => m.answerable === false)),
    ).toBe(true);
  });

  it('serves metrics only with the metrics token, and counts outcomes', async () => {
    await askJson(skA, 'How long do Pro plan refunds take?');
    await askJson(skA, 'Do you sell submarines?');
    expect((await fetch(`${stack.baseUrl}/metrics`)).status).toBe(404);
    (stack.deps.env as { METRICS_TOKEN?: string }).METRICS_TOKEN = 'metrics-test-token';
    expect(
      (await fetch(`${stack.baseUrl}/metrics`, { headers: { authorization: 'Bearer wrong-token-here!!' } }))
        .status,
    ).toBe(404);
    const res = await fetch(`${stack.baseUrl}/metrics`, {
      headers: { authorization: 'Bearer metrics-test-token' },
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toMatch(/askdocs_chat_answers_total\{outcome="answered"\} \d+/);
    expect(text).toMatch(/askdocs_chat_answers_total\{outcome="not_found"\} \d+/);
    expect(text).toMatch(/askdocs_chat_step_ms_count\{step="rerank"\} \d+/);
    expect(text).toContain('askdocs_http_requests_total{method="POST",route="/v1/chat",status="2xx"}');
  });

  it('says when it runs offline (fake AI), so the screens can warn that answers are only quoted', async () => {
    const methods = await (await fetch(`${stack.baseUrl}/v1/auth-methods`)).json();
    expect(methods.offline).toBe(true);
    const config = await (
      await fetch(`${stack.baseUrl}/v1/widget/config`, { headers: { authorization: `Bearer ${skA}` } })
    ).json();
    expect(config.offline).toBe(true);
  });

  it('offers the public demo login only offline, outside production, once the demo account exists', async () => {
    const methods = async () => (await fetch(`${stack.baseUrl}/v1/auth-methods`)).json();
    expect(await methods()).not.toHaveProperty('demoLogin'); // no demo account yet
    await stack.deps.auth.api.signUpEmail({
      body: { email: DEMO_LOGIN.email, password: DEMO_LOGIN.password, name: 'Demo Owner' },
    });
    expect((await methods()).demoLogin).toEqual(DEMO_LOGIN);

    // With real models the demo login is never offered, even though the account exists.
    const ai = stack.deps.ai as { provider: 'fake' | 'live' };
    ai.provider = 'live';
    try {
      const live = await methods();
      expect(live.offline).toBe(false);
      expect(live).not.toHaveProperty('demoLogin');
    } finally {
      ai.provider = 'fake';
    }
    // Nor in production.
    const env = stack.deps.env as { NODE_ENV: string };
    env.NODE_ENV = 'production';
    try {
      expect(await methods()).not.toHaveProperty('demoLogin');
    } finally {
      env.NODE_ENV = 'test';
    }
  });

  it('rejects questions over 2,000 characters', async () => {
    const { status, json } = await askJson(skA, 'x'.repeat(2001));
    expect(status).toBe(400);
    expect(json.error.code).toBe('VALIDATION_FAILED');
  });
});

// ---------- test models ----------

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

/** An embedding model that never answers and gives up only when its signal is aborted. */
function hangingEmbedding() {
  let aborted = false;
  const model = new MockEmbeddingModelV4({
    doEmbed: ({ abortSignal }) =>
      new Promise((_, reject) =>
        abortSignal?.addEventListener('abort', () => {
          aborted = true;
          reject(abortSignal.reason);
        }),
      ),
  });
  return { model, aborted: () => aborted };
}

function textModel(deltas: string[]) {
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: new ReadableStream({
        start(c) {
          c.enqueue({ type: 'text-start', id: 't' });
          for (const d of deltas) c.enqueue({ type: 'text-delta', id: 't', delta: d });
          c.enqueue({ type: 'text-end', id: 't' });
          c.enqueue({ type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage });
          c.close();
        },
      }),
    }),
  });
}

function failingModel() {
  return new MockLanguageModelV4({
    doStream: async () => {
      throw new Error('provider down');
    },
  });
}

function slowModel(onWord: () => void, onAbort: () => void) {
  return new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => {
      abortSignal?.addEventListener('abort', onAbort);
      let i = 0;
      return {
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: 'text-start', id: 't' });
          },
          async pull(c) {
            await new Promise((r) => setTimeout(r, 100));
            if (abortSignal?.aborted) return c.close();
            if (i++ > 200) {
              c.enqueue({ type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage });
              return c.close();
            }
            onWord();
            c.enqueue({ type: 'text-delta', id: 't', delta: `word${i} ` });
          },
        }),
      };
    },
  });
}
