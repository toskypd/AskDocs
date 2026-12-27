import { describe, expect, it } from 'vitest';
import { EnvError, emailSignInEnabled, parseServerEnv } from './env.ts';

const base = {
  APP_URL: 'http://localhost:3100',
  API_URL: 'http://localhost:4000',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  QDRANT_URL: 'http://localhost:6333',
  DOCS_AI_URL: 'http://localhost:8000',
  DOCS_AI_TOKEN: 'a'.repeat(32),
  BETTER_AUTH_SECRET: 'b'.repeat(32),
};

describe('parseServerEnv', () => {
  it('accepts a minimal local config with fakes', () => {
    const env = parseServerEnv(base);
    expect(env.AI_PROVIDER).toBe('fake');
    expect(env.EMBEDDING_DIMENSIONS).toBe(1536);
    expect(env.CHAT_FALLBACK_MODELS).toEqual([]);
  });

  it('refuses to start when a required secret is missing, naming it', () => {
    const { BETTER_AUTH_SECRET: _, ...rest } = base;
    expect(() => parseServerEnv(rest)).toThrow(EnvError);
    expect(() => parseServerEnv(rest)).toThrow(/BETTER_AUTH_SECRET/);
  });

  it('treats empty strings as missing', () => {
    expect(() => parseServerEnv({ ...base, DOCS_AI_TOKEN: '' })).toThrow(/DOCS_AI_TOKEN/);
  });

  it('refuses fake AI, test login and missing Google in production', () => {
    let err: EnvError | undefined;
    try {
      parseServerEnv({ ...base, NODE_ENV: 'production', E2E_TEST_LOGIN: 'true' });
    } catch (e) {
      err = e as EnvError;
    }
    expect(err?.issues.join('\n')).toMatch(/AI_PROVIDER/);
    expect(err?.issues.join('\n')).toMatch(/E2E_TEST_LOGIN/);
    expect(err?.issues.join('\n')).toMatch(/GOOGLE_CLIENT_ID/);
  });

  it('requires keys and models for live AI', () => {
    expect(() => parseServerEnv({ ...base, AI_PROVIDER: 'live' })).toThrow(/OPENROUTER_API_KEY/);
    expect(() =>
      parseServerEnv({
        ...base,
        AI_PROVIDER: 'live',
        OPENROUTER_API_KEY: 'k',
        CHAT_MODEL: 'a/b',
        REWRITE_MODEL: 'a/b',
      }),
    ).not.toThrow();
  });

  it('requires both Google values or neither', () => {
    expect(() => parseServerEnv({ ...base, GOOGLE_CLIENT_ID: 'x' })).toThrow(/GOOGLE_CLIENT_SECRET/);
  });

  it('parses fallback models and the rerank cutoff', () => {
    const env = parseServerEnv({ ...base, CHAT_FALLBACK_MODELS: 'a/b, c/d', MIN_RERANK_SCORE: '-2.5' });
    expect(env.CHAT_FALLBACK_MODELS).toEqual(['a/b', 'c/d']);
    expect(env.MIN_RERANK_SCORE).toBe(-2.5);
  });
});

describe('emailSignInEnabled', () => {
  it('is on only outside production without Google keys', () => {
    expect(emailSignInEnabled({ NODE_ENV: 'development', GOOGLE_CLIENT_ID: undefined })).toBe(true);
    expect(emailSignInEnabled({ NODE_ENV: 'development', GOOGLE_CLIENT_ID: 'id' })).toBe(false);
    expect(emailSignInEnabled({ NODE_ENV: 'production', GOOGLE_CLIENT_ID: undefined })).toBe(false);
  });
});
