import { describe, expect, it } from 'vitest';
import { type Block, chunkBlocks, embeddingText } from './chunking.ts';
import { chunkId, uuidV5, uuidV7 } from './ids.ts';
import { countTokens } from './tokens.ts';

const para = (text: string, page: number | null = 1): Block => ({ type: 'paragraph', text, page });
const h = (level: number, text: string, page: number | null = 1): Block => ({
  type: 'heading',
  level,
  text,
  page,
});
const sentence = (i: number) => `Sentence number ${i} explains one specific detail about the refund policy.`;
const longParagraph = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => sentence(i + from)).join(' ');

describe('chunkBlocks', () => {
  it('keeps every chunk at or under the maximum and near the target', () => {
    const blocks = [h(1, 'Policy'), ...Array.from({ length: 30 }, (_, i) => para(longParagraph(8, i * 8)))];
    const { chunks } = chunkBlocks(blocks);
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) {
      expect(c.tokenCount).toBeLessThanOrEqual(600);
      expect(c.tokenCount).toBe(countTokens(c.text));
    }
    const middle = chunks.slice(0, -1);
    const avg = middle.reduce((s, c) => s + c.tokenCount, 0) / middle.length;
    expect(avg).toBeGreaterThan(300);
    expect(avg).toBeLessThanOrEqual(460);
  });

  it('splits at headings and records the heading path', () => {
    const { chunks } = chunkBlocks([
      h(1, 'Billing'),
      para('Intro to billing.'),
      h(2, 'Refunds'),
      para('Refunds take 30 days.'),
      h(2, 'Invoices'),
      para('Invoices are monthly.'),
      h(1, 'Support'),
      para('Email us.'),
    ]);
    expect(chunks.map((c) => [c.headingPath, c.text])).toEqual([
      ['Billing', 'Intro to billing.'],
      ['Billing > Refunds', 'Refunds take 30 days.'],
      ['Billing > Invoices', 'Invoices are monthly.'],
      ['Support', 'Email us.'],
    ]);
  });

  it('splits a huge paragraph by sentences, never inside a word', () => {
    const text = longParagraph(120);
    const { chunks } = chunkBlocks([para(text)]);
    expect(chunks.length).toBeGreaterThan(2);
    const words = new Set(text.split(/\s+/));
    for (const c of chunks) {
      for (const w of c.text.split(/\s+/)) expect(words.has(w)).toBe(true);
      expect(c.tokenCount).toBeLessThanOrEqual(600);
    }
  });

  it('splits even a single giant sentence by whole words', () => {
    const giant = Array.from({ length: 2000 }, (_, i) => `word${i}`).join(' ');
    const { chunks } = chunkBlocks([para(giant)]);
    expect(chunks.every((c) => c.tokenCount <= 600)).toBe(true);
    expect(chunks.map((c) => c.text).join(' ')).toBe(giant);
  });

  it('overlaps consecutive chunks of the same section by about 60 tokens', () => {
    const { chunks } = chunkBlocks(Array.from({ length: 12 }, (_, i) => para(longParagraph(4, i * 4))));
    expect(chunks.length).toBeGreaterThan(1);
    const [a, b] = chunks;
    // Chunk b opens with the tail of chunk a (whole sentences, at most 60 tokens), then new text.
    const overlap = b?.text.slice(0, b.text.indexOf('\n\n')) ?? '';
    expect(overlap.length).toBeGreaterThan(0);
    expect(a?.text.endsWith(overlap)).toBe(true);
    expect(countTokens(overlap)).toBeLessThanOrEqual(60);
  });

  it('does not overlap across headings', () => {
    const { chunks } = chunkBlocks([h(1, 'A'), para(longParagraph(3)), h(1, 'B'), para('Fresh start.')]);
    expect(chunks[1]?.text).toBe('Fresh start.');
  });

  it('keeps a table whole when it fits', () => {
    const table = '| Plan | Price |\n|---|---|\n| Starter | $9 |\n| Pro | $29 |';
    const { chunks } = chunkBlocks([para('Prices below.'), { type: 'table', markdown: table, page: 2 }]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.text).toContain(table);
    expect(chunks[0]?.pageStart).toBe(1);
    expect(chunks[0]?.pageEnd).toBe(2);
  });

  it('splits a large table by rows and repeats the header row', () => {
    const header = '| Code | Meaning | Fix |\n|---|---|---|';
    const rows = Array.from(
      { length: 150 },
      (_, i) => `| ERR-${4000 + i} | Upload failed for reason ${i} | Try again later |`,
    );
    const { chunks } = chunkBlocks([{ type: 'table', markdown: `${header}\n${rows.join('\n')}`, page: 1 }]);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(c.text.startsWith(header)).toBe(true);
      expect(c.tokenCount).toBeLessThanOrEqual(600);
    }
    const allRows = chunks.flatMap((c) => c.text.split('\n').slice(2));
    expect(allRows).toEqual(rows);
  });

  it('drops repeated page headers and footers and reports them', () => {
    const blocks: Block[] = [];
    for (let page = 1; page <= 5; page++) {
      blocks.push(
        para('Acme Handbook — Confidential', page),
        para(`Real content for page ${page}.`, page),
        para(`Page ${page} of 5`, page),
      );
    }
    const { chunks, dropped } = chunkBlocks(blocks, { pageCount: 5 });
    const all = chunks.map((c) => c.text).join('\n');
    expect(all).not.toContain('Confidential');
    expect(all).not.toMatch(/Page \d of 5/);
    expect(all).toContain('Real content for page 3.');
    expect(dropped.map((d) => [d.reason, d.occurrences])).toEqual([
      ['repeated-header-footer', 5],
      ['repeated-header-footer', 5],
    ]);
  });

  it('keeps lines that repeat on only a few pages', () => {
    const blocks = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((p) => [
      para(`Body ${p}.`, p),
      ...(p <= 2 ? [para('Note: prices exclude VAT', p)] : []),
    ]);
    const { chunks } = chunkBlocks(blocks, { pageCount: 8 });
    expect(chunks.map((c) => c.text).join('\n')).toContain('prices exclude VAT');
  });

  it('drops empty chunks and logs them', () => {
    const { chunks, dropped } = chunkBlocks([h(1, 'Title'), para('—'), h(1, 'Next'), para('Content.')]);
    // 'Title' has body text ('—', dropped as empty), so it is not treated as a bare heading.
    expect(chunks.map((c) => c.text)).toEqual(['Content.']);
    expect(dropped).toEqual([{ reason: 'empty', text: '—', occurrences: 1 }]);
  });

  it('keeps a heading that has nothing under it, such as a one-line image or slide', () => {
    const { chunks } = chunkBlocks([h(2, 'Warranty lasts two years.')]);
    expect(chunks.map((c) => [c.headingPath, c.text])).toEqual([
      ['Warranty lasts two years.', 'Warranty lasts two years.'],
    ]);
    const nested = chunkBlocks([h(1, 'Billing'), h(2, 'Refunds'), para('30 days.'), h(2, 'Invoices')]).chunks;
    expect(nested.map((c) => c.text)).toEqual(['30 days.', 'Invoices']);
  });

  it('numbers chunks in order', () => {
    const { chunks } = chunkBlocks([h(1, 'A'), para('a.'), h(1, 'B'), para('b.')]);
    expect(chunks.map((c) => c.index)).toEqual([0, 1]);
  });
});

describe('embeddingText', () => {
  it('prefixes document name and heading path', () => {
    expect(embeddingText('Refunds.pdf', 'Billing > Refunds', 'Text.')).toBe(
      'Refunds.pdf\nBilling > Refunds\n\nText.',
    );
    expect(embeddingText('notes.txt', '', 'Text.')).toBe('notes.txt\n\nText.');
  });
});

describe('ids', () => {
  it('derives stable chunk ids and valid UUIDs', () => {
    expect(chunkId('d', 1, 0)).toBe(chunkId('d', 1, 0));
    expect(chunkId('d', 1, 0)).not.toBe(chunkId('d', 2, 0));
    expect(uuidV5('x')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuidV7()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuidV7(1000) < uuidV7(2000)).toBe(true);
  });
});
