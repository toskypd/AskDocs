import { describe, expect, it } from 'vitest';
import { SseParser } from './sse.ts';

const enc = new TextEncoder();

function feedAll(chunks: (string | Uint8Array)[]) {
  const p = new SseParser();
  const out = chunks.flatMap((c) => p.push(typeof c === 'string' ? enc.encode(c) : c));
  return [...out, ...p.end()];
}

describe('SseParser', () => {
  it('parses events and ignores comments', () => {
    expect(
      feedAll(['event: delta\ndata: {"text":"Hi"}\n\n: keep-alive\n\nevent: done\ndata: {}\n\n']),
    ).toEqual([
      { event: 'delta', data: '{"text":"Hi"}' },
      { event: 'done', data: '{}' },
    ]);
  });

  it('handles an event split at every possible byte', () => {
    const text = 'event: delta\r\ndata: {"text":"Grüße 👋 [1]"}\r\n\r\n';
    const bytes = enc.encode(text);
    for (let cut = 1; cut < bytes.length; cut++) {
      expect(feedAll([bytes.slice(0, cut), bytes.slice(cut)]), `cut at ${cut}`).toEqual([
        { event: 'delta', data: '{"text":"Grüße 👋 [1]"}' },
      ]);
    }
  });

  it('handles one byte at a time', () => {
    const bytes = enc.encode('event: a\ndata: 1\n\nevent: b\ndata: 2\n\n');
    expect(feedAll([...bytes].map((b) => new Uint8Array([b])))).toEqual([
      { event: 'a', data: '1' },
      { event: 'b', data: '2' },
    ]);
  });

  it('joins multi-line data and flushes a final event without a blank line', () => {
    expect(feedAll(['data: line1\ndata: line2\n\nevent: done\ndata: x'])).toEqual([
      { event: 'message', data: 'line1\nline2' },
      { event: 'done', data: 'x' },
    ]);
  });
});
