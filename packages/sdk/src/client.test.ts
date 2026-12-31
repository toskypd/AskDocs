import { describe, expect, it } from 'vitest';
import { AskDocs, AskDocsError } from './index.ts';

function sseResponse(chunks: string[]) {
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(ch));
        c.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}

const STREAM = [
  'event: start\ndata: {"conversationId":"c1","messageId":"m1"}\n\nevent: del',
  'ta\ndata: {"text":"Refunds take "}\n\nevent: delta\ndata: {"text":"30 days [1]."}\n\n',
  'event: sources\ndata: {"sources":[{"number":1,"document":"Refunds.pdf","page":3,"snippet":"..."}]}\n\nevent: done\ndata: {"answerable":true}\n\n',
];

describe('AskDocs', () => {
  it('sends the key in the header, never in the URL, and assembles the answer', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = new AskDocs({
      apiKey: 'sk_live_test',
      baseUrl: 'https://api.example.com/',
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init as RequestInit });
        return sseResponse(STREAM);
      },
    });
    const answer = await client.ask('How do refunds work?');
    expect(answer).toEqual({
      conversationId: 'c1',
      messageId: 'm1',
      answer: 'Refunds take 30 days [1].',
      sources: [{ number: 1, document: 'Refunds.pdf', page: 3, snippet: '...' }],
      answerable: true,
    });
    expect(calls[0]?.url).toBe('https://api.example.com/v1/chat');
    expect(calls[0]?.url).not.toContain('sk_live_test');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer sk_live_test');
  });

  it('passes on that an answer cites no source', async () => {
    const client = new AskDocs({
      apiKey: 'sk_live_test',
      fetch: async () =>
        sseResponse([
          'event: start\ndata: {"conversationId":"c1","messageId":"m1"}\n\n',
          'event: delta\ndata: {"text":"Refunds take 30 days."}\n\nevent: sources\ndata: {"sources":[]}\n\n',
          'event: done\ndata: {"answerable":true,"uncited":true}\n\n',
        ]),
    });
    expect(await client.ask('q')).toMatchObject({
      answer: 'Refunds take 30 days.',
      sources: [],
      uncited: true,
    });
  });

  it('retries 5xx before the response starts, reusing the same request id', async () => {
    const ids: string[] = [];
    let n = 0;
    const client = new AskDocs({
      apiKey: 'k',
      fetch: async (_url, init) => {
        ids.push((init!.headers as Record<string, string>)['x-request-id'] as string);
        return ++n === 1 ? new Response('{}', { status: 503 }) : sseResponse(STREAM);
      },
    });
    expect((await client.ask('q')).answer).toContain('30 days');
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
  });

  it('throws typed errors with the API code', async () => {
    const client = new AskDocs({
      apiKey: 'k',
      maxRetries: 0,
      fetch: async () =>
        new Response(
          JSON.stringify({ error: { code: 'QUOTA_EXCEEDED', message: 'Monthly limit reached.' } }),
          { status: 429 },
        ),
    });
    const err = await client.ask('q').catch((e) => e);
    expect(err).toBeInstanceOf(AskDocsError);
    expect(err).toMatchObject({ code: 'QUOTA_EXCEEDED', status: 429, message: 'Monthly limit reached.' });
  });

  it('turns a stream error event into a AskDocsError and does not retry mid-stream', async () => {
    let n = 0;
    const client = new AskDocs({
      apiKey: 'k',
      fetch: async () => {
        n++;
        return sseResponse([
          'event: start\ndata: {"conversationId":"c","messageId":"m"}\n\nevent: error\ndata: {"code":"AI_UNAVAILABLE","message":"Interrupted","requestId":"r1"}\n\n',
        ]);
      },
    });
    await expect(client.ask('q')).rejects.toMatchObject({ code: 'AI_UNAVAILABLE', requestId: 'r1' });
    expect(n).toBe(1);
  });

  it('supports AbortSignal', async () => {
    const ac = new AbortController();
    ac.abort();
    const client = new AskDocs({
      apiKey: 'k',
      fetch: (url, init) => fetch(String(url).replace(/.*/, 'http://127.0.0.1:1'), init),
    });
    await expect(client.ask('q', { signal: ac.signal })).rejects.toThrow();
  });
});
