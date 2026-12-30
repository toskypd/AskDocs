import { describe, expect, it } from 'vitest';
import { EnvError, emailAllowed, emailSignInEnabled, parseServerEnv } from './env.ts';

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

  it('requires ALLOWED_EMAILS in production, so a public server is never open to every Google account', () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      AI_PROVIDER: 'live',
      OPENROUTER_API_KEY: 'k',
      CHAT_MODEL: 'm',
      REWRITE_MODEL: 'm',
      GOOGLE_CLIENT_ID: 'id',
      GOOGLE_CLIENT_SECRET: 'secret',
    };
    expect(() => parseServerEnv(prod)).toThrow(/ALLOWED_EMAILS/);
    expect(
      parseServerEnv({ ...prod, ALLOWED_EMAILS: 'Me@Example.com, @team.example' }).ALLOWED_EMAILS,
    ).toEqual(['me@example.com', '@team.example']);
  });

  it('requires ALLOWED_EMAILS whenever Google sign-in is set up, even outside production', () => {
    const google = { ...base, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' };
    expect(() => parseServerEnv(google)).toThrow(/ALLOWED_EMAILS/);
    expect(parseServerEnv({ ...google, ALLOWED_EMAILS: '@team.example' }).ALLOWED_EMAILS).toEqual([
      '@team.example',
    ]);
  });

  it('matches allowed emails exactly or by whole domain, ignoring case', () => {
    const allowed = ['me@example.com', '@team.example'];
    expect(emailAllowed('ME@example.com', allowed)).toBe(true);
    expect(emailAllowed('anyone@team.example', allowed)).toBe(true);
    expect(emailAllowed('you@example.com', allowed)).toBe(false);
    expect(emailAllowed('x@evilteam.example', allowed)).toBe(false);
    expect(emailAllowed('x@team.example.evil.test', allowed)).toBe(false);
    // No list: everyone (local development only; production requires a list).
    expect(emailAllowed('anyone@anywhere.test', [])).toBe(true);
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
