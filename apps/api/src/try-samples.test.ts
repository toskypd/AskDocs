import { describe, expect, it } from 'vitest';
import { checkOpenRouterKey } from './try-samples.ts';

const answering = (status: number) => (async () => new Response('{}', { status })) as unknown as typeof fetch;

describe('checkOpenRouterKey', () => {
  it('reports a key OpenRouter refuses as rejected', async () => {
    expect(await checkOpenRouterKey('sk-or-v1-wrong', answering(401))).toBe('rejected');
    expect(await checkOpenRouterKey('sk-or-v1-wrong', answering(403))).toBe('rejected');
  });

  it('reports an accepted key as ok', async () => {
    expect(await checkOpenRouterKey('sk-or-v1-right', answering(200))).toBe('ok');
  });

  it('never blames the key for an outage or a network error', async () => {
    expect(await checkOpenRouterKey('sk-or-v1-right', answering(503))).toBe('unknown');
    const offline = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await checkOpenRouterKey('sk-or-v1-right', offline)).toBe('unknown');
  });

  it('treats a missing key as rejected without asking OpenRouter', async () => {
    let asked = false;
    const spy = (async () => {
      asked = true;
      return new Response('{}');
    }) as unknown as typeof fetch;
    expect(await checkOpenRouterKey(undefined, spy)).toBe('rejected');
    expect(asked).toBe(false);
  });
});
