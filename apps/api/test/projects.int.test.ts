import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from './helpers.ts';

let api: Awaited<ReturnType<typeof startApi>>;
beforeAll(async () => {
  api = await startApi(
    { qdrant: true, valkey: true },
    {
      E2E_TEST_LOGIN: 'true',
      ALLOWED_EMAILS: '@example.com, @team.test, Boss@Other.test',
      // Low limits so the per-owner limits can be tested without thousands of files.
      MAX_PROJECTS_PER_OWNER: '3',
      MAX_DOCUMENTS_PER_PROJECT: '2',
      MAX_PROJECT_STORAGE_MB: '1',
      UPLOADS_PER_OWNER_PER_HOUR: '6',
    },
  );
});
afterAll(async () => api?.stop());

describe('owner: sign in, projects and keys', () => {
  it('rejects owner routes without a session', async () => {
    const res = await api.client().request('GET', '/v1/projects');
    expect(res.status).toBe(401);
    expect(res.json.error).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(res.json.error.requestId).toBeTruthy();
  });

  it('lets an owner sign in, create a project and create a key shown once', async () => {
    const owner = api.client();
    await owner.signUp('alice@example.com');

    const created = await owner.request('POST', '/v1/projects', { name: 'Help centre' });
    expect(created.status).toBe(201);
    const projectId = created.json.project.id;
    expect(created.json.project).toMatchObject({ name: 'Help centre', monthlyQuestionLimit: 1000 });

    const key = await owner.request('POST', `/v1/projects/${projectId}/keys`, { kind: 'publishable' });
    expect(key.status).toBe(201);
    expect(key.json.key.secret).toMatch(/^pk_live_/);

    const list = await owner.request('GET', `/v1/projects/${projectId}/keys`);
    expect(list.json.keys).toHaveLength(1);
    expect(JSON.stringify(list.json)).not.toContain(key.json.key.secret);

    const stored = await api.deps.db.apiKey.findFirstOrThrow({ where: { projectId } });
    expect(stored.hash).not.toContain(key.json.key.secret);

    const revoked = await owner.request('DELETE', `/v1/projects/${projectId}/keys/${key.json.key.id}`);
    expect(revoked.status).toBe(204);
    expect((await owner.request('DELETE', `/v1/projects/${projectId}/keys/${key.json.key.id}`)).status).toBe(
      204,
    );
  });

  it("returns 404 for another owner's project and keys", async () => {
    const alice = api.client();
    await alice.signUp('alice2@example.com');
    const { json } = await alice.request('POST', '/v1/projects', { name: 'Private' });
    const id = json.project.id;

    const bob = api.client();
    await bob.signUp('bob@example.com');
    for (const [method, path, body] of [
      ['GET', `/v1/projects/${id}`],
      ['PATCH', `/v1/projects/${id}`, { name: 'Hacked' }],
      ['DELETE', `/v1/projects/${id}`],
      ['GET', `/v1/projects/${id}/keys`],
      ['POST', `/v1/projects/${id}/keys`, { kind: 'secret' }],
    ] as const) {
      const res = await bob.request(method, path, body);
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    expect((await bob.request('GET', '/v1/projects')).json.projects).toEqual([]);
    expect((await alice.request('GET', `/v1/projects/${id}`)).json.project.name).toBe('Private');
  });

  it('validates input with a consistent error shape', async () => {
    const owner = api.client();
    await owner.signUp('carol@example.com');
    const res = await owner.request('POST', '/v1/projects', { name: '' });
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe('VALIDATION_FAILED');
    const { json } = await owner.request('POST', '/v1/projects', { name: 'P' });
    const bad = await owner.request('PATCH', `/v1/projects/${json.project.id}`, {
      allowedOrigins: ['https://shop.example/path'],
    });
    expect(bad.status).toBe(400);
    const good = await owner.request('PATCH', `/v1/projects/${json.project.id}`, {
      allowedOrigins: ['https://shop.example.com'],
      welcomeMessage: 'Hello',
    });
    expect(good.json.project.allowedOrigins).toEqual(['https://shop.example.com']);
  });

  it('deletes a project for good', async () => {
    const owner = api.client();
    await owner.signUp('dave@example.com');
    const { json } = await owner.request('POST', '/v1/projects', { name: 'Temp' });
    expect((await owner.request('DELETE', `/v1/projects/${json.project.id}`)).status).toBe(204);
    expect((await owner.request('GET', `/v1/projects/${json.project.id}`)).status).toBe(404);
    expect(await api.deps.db.project.count({ where: { id: json.project.id } })).toBe(0);
  });

  it('only lets allowed emails create an account (ALLOWED_EMAILS)', async () => {
    const stranger = api.client();
    const refused = await stranger.request('POST', '/api/auth/sign-up/email', {
      email: 'mallory@evil.test',
      password: 'test-password-123',
      name: 'mallory',
    });
    expect(refused.status).toBe(403);
    expect((await stranger.request('GET', '/v1/projects')).status).toBe(401);
    // A look-alike domain is not the allowed domain.
    await expect(api.client().signUp('eve@notteam.test')).rejects.toThrow(/403/);

    const boss = api.client();
    await boss.signUp('boss@other.test');
    expect((await boss.request('GET', '/v1/projects')).status).toBe(200);
  });

  it('limits projects per owner', async () => {
    const owner = api.client();
    await owner.signUp('limits-projects@example.com');
    for (let i = 1; i <= 3; i++)
      expect((await owner.request('POST', '/v1/projects', { name: `P${i}` })).status).toBe(201);
    const fourth = await owner.request('POST', '/v1/projects', { name: 'P4' });
    expect(fourth.status).toBe(403);
    expect(fourth.json.error.code).toBe('LIMIT_REACHED');
  });

  it('limits documents and storage per project, and uploads per owner', async () => {
    const owner = api.client();
    await owner.signUp('limits-docs@example.com');
    const projectId = (await owner.request('POST', '/v1/projects', { name: 'Docs' })).json.project.id;
    const upload = async (name: string, content: string) => {
      const form = new FormData();
      form.append('file', new Blob([content]), name);
      const res = await fetch(`${api.baseUrl}/v1/projects/${projectId}/documents`, {
        method: 'POST',
        headers: { cookie: owner.cookie, origin: owner.origin },
        body: form,
      });
      return { status: res.status, json: (await res.json()) as any };
    };
    expect((await upload('a.txt', 'First document.')).status).toBe(202);
    // Storage: 1 MB per project in this test.
    const big = await upload('big.txt', 'x'.repeat(1024 * 1024));
    expect(big.status).toBe(403);
    expect(big.json.error.code).toBe('LIMIT_REACHED');
    expect((await upload('b.txt', 'Second document.')).status).toBe(202);
    // Documents: 2 per project. A new name is refused, but replacing an existing one is allowed.
    const third = await upload('c.txt', 'Third document.');
    expect(third.status).toBe(403);
    expect(third.json.error.code).toBe('LIMIT_REACHED');
    expect((await upload('a.txt', 'First document, version 2.')).status).toBe(202);
    // Uploads: 6 per hour per owner (5 used above, including refused ones).
    expect((await upload('b.txt', 'Second document, version 2.')).status).toBe(202);
    const tooMany = await upload('a.txt', 'First document, version 3.');
    expect(tooMany.status).toBe(429);
    expect(tooMany.json.error.code).toBe('RATE_LIMITED');
  });

  it('refuses owner changes sent from another website', async () => {
    const owner = api.client();
    await owner.signUp('limits-origin@example.com');
    const res = await owner.request(
      'POST',
      '/v1/projects',
      { name: 'Forged' },
      { origin: 'https://evil.example' },
    );
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('FORBIDDEN');
    expect((await owner.request('GET', '/v1/projects')).json.projects).toHaveLength(0);
  });

  it('sends basic security headers', async () => {
    const res = await fetch(`${api.baseUrl}/healthz`);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });

  it('supports the test-only login', async () => {
    const tester = api.client();
    const res = await tester.request('POST', '/v1/test-login', { email: 'e2e@example.com' });
    expect(res.status).toBe(200);
    expect((await tester.request('GET', '/v1/projects')).status).toBe(200);
  });

  it('reports health and readiness', async () => {
    expect((await api.client().request('GET', '/healthz')).status).toBe(200);
    const ready = await api.client().request('GET', '/readyz');
    expect(ready.json.checks.postgres).toBe(true);
  });
});
