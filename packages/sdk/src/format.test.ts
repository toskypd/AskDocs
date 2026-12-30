import { describe, expect, it } from 'vitest';
import { formatAnswer, inline } from './format.ts';

describe('formatAnswer', () => {
  it('keeps HTML and scripts as plain text (test 11, data side)', () => {
    const blocks = formatAnswer('<script>alert(1)</script> <img src=x onerror=alert(2)>');
    expect(blocks).toEqual([
      {
        type: 'p',
        content: [{ type: 'text', text: '<script>alert(1)</script> <img src=x onerror=alert(2)>' }],
      },
    ]);
  });

  it('allows bold, lists, line breaks and only https links', () => {
    expect(formatAnswer('**Plans**\nStarter [1]\n\n- one\n- two\n\n1. a\n2. b')).toEqual([
      {
        type: 'p',
        content: [
          { type: 'bold', text: 'Plans' },
          { type: 'br' },
          { type: 'text', text: 'Starter' },
          { type: 'cite', number: 1 },
        ],
      },
      { type: 'ul', items: [[{ type: 'text', text: 'one' }], [{ type: 'text', text: 'two' }]] },
      { type: 'ol', items: [[{ type: 'text', text: 'a' }], [{ type: 'text', text: 'b' }]] },
    ]);
    expect(inline('[docs](https://example.com/a) and https://x.example/b.')).toEqual([
      { type: 'link', text: 'docs', href: 'https://example.com/a' },
      { type: 'text', text: ' and ' },
      { type: 'link', text: 'https://x.example/b', href: 'https://x.example/b' },
      { type: 'text', text: '.' },
    ]);
  });

  it('attaches citations to the word before them, with no space before punctuation', () => {
    expect(inline('Founded by Marta Ollenquist [1].')).toEqual([
      { type: 'text', text: 'Founded by Marta Ollenquist' },
      { type: 'cite', number: 1 },
      { type: 'text', text: '.' },
    ]);
    expect(inline('In 2019 [1] [2] , by two founders [3]')).toEqual([
      { type: 'text', text: 'In 2019' },
      { type: 'cite', number: 1 },
      { type: 'cite', number: 2 },
      { type: 'text', text: ', by two founders' },
      { type: 'cite', number: 3 },
    ]);
    // The space before the next word stays.
    expect(inline('Pune [1] and Oslo [2].')).toEqual([
      { type: 'text', text: 'Pune' },
      { type: 'cite', number: 1 },
      { type: 'text', text: ' and Oslo' },
      { type: 'cite', number: 2 },
      { type: 'text', text: '.' },
    ]);
  });

  it('does not turn javascript: or http: links into links', () => {
    for (const bad of ['[x](javascript:alert(1))', '[x](http://evil.example)', 'javascript:alert(1)']) {
      const tokens = inline(bad);
      expect(tokens.some((t) => t.type === 'link')).toBe(false);
    }
  });
});
