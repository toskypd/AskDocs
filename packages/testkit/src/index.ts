export * from './fake-docs-ai.ts';
export * from './sse.ts';

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseServerEnv, type ServerEnv } from '@docchat/contracts';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { QdrantContainer, type StartedQdrantContainer } from '@testcontainers/qdrant';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

// Same pinned versions as docker-compose.yml.
export const IMAGES = {
  postgres: 'postgres:17.12-alpine',
  valkey: 'valkey/valkey:8.1.13-alpine',
  qdrant: 'qdrant/qdrant:v1.21.0',
} as const;

const DB_PACKAGE = resolve(import.meta.dirname, '../../db');

export interface Infra {
  env: ServerEnv;
  stop(): Promise<void>;
}

/** Starts the requested services in containers, migrates the database and returns a matching config. */
export async function startInfra(
  services: { qdrant?: boolean; valkey?: boolean } = {},
  overrides: Record<string, string> = {},
): Promise<Infra> {
  const started: StartedTestContainer[] = [];
  const pg: StartedPostgreSqlContainer = await new PostgreSqlContainer(IMAGES.postgres).start();
  started.push(pg);
  const valkey = services.valkey
    ? await new GenericContainer(IMAGES.valkey)
        .withExposedPorts(6379)
        .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
        .start()
    : undefined;
  if (valkey) started.push(valkey);
  const qdrant: StartedQdrantContainer | undefined = services.qdrant
    ? await new QdrantContainer(IMAGES.qdrant).start()
    : undefined;
  if (qdrant) started.push(qdrant);

  const databaseUrl = pg.getConnectionUri();
  migrate(databaseUrl);

  const env = parseServerEnv({
    NODE_ENV: 'test',
    APP_URL: 'http://localhost:3999',
    API_URL: 'http://localhost:4999',
    DATABASE_URL: databaseUrl,
    REDIS_URL: valkey ? `redis://${valkey.getHost()}:${valkey.getMappedPort(6379)}` : 'redis://127.0.0.1:1',
    QDRANT_URL: qdrant ? `http://${qdrant.getHost()}:${qdrant.getMappedPort(6333)}` : 'http://127.0.0.1:1',
    DOCS_AI_URL: 'http://127.0.0.1:1',
    DOCS_AI_TOKEN: randomBytes(16).toString('hex'),
    BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
    STORAGE_LOCAL_DIR: mkdtempSync(join(tmpdir(), 'docchat-files-')),
    AI_PROVIDER: 'fake',
    LOG_LEVEL: 'silent',
    ...overrides,
  });
  return {
    env,
    async stop() {
      await Promise.all(started.map((c) => c.stop()));
    },
  };
}

export function migrate(databaseUrl: string) {
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: DB_PACKAGE,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });
}

/** Minimal cookie-keeping HTTP client for tests. */
export class TestClient {
  cookie = '';
  readonly baseUrl: string;
  readonly origin: string;
  constructor(baseUrl: string, origin: string) {
    this.baseUrl = baseUrl;
    this.origin = origin;
  }

  async request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(this.baseUrl + path, {
      method,
      headers: {
        origin: this.origin,
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? null : JSON.stringify(body),
    });
    const setCookies = res.headers.getSetCookie();
    if (setCookies.length) {
      const jar = new Map(
        this.cookie
          .split('; ')
          .filter(Boolean)
          .map((c) => c.split('=', 2) as [string, string]),
      );
      for (const c of setCookies) {
        const [pair] = c.split(';');
        const [k, v] = (pair ?? '').split('=', 2);
        if (k) jar.set(k, v ?? '');
      }
      this.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    const text = await res.text();
    // biome-ignore lint/suspicious/noExplicitAny: test helper returns loosely typed JSON for assertions
    let json: any;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    return { status: res.status, json, text, headers: res.headers };
  }

  async signUp(email: string, password = 'test-password-123') {
    const res = await this.request('POST', '/api/auth/sign-up/email', {
      email,
      password,
      name: email.split('@')[0],
    });
    if (res.status !== 200) throw new Error(`sign-up failed: ${res.status} ${res.text}`);
    return res;
  }
}
