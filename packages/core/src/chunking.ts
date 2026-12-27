import { countTokens } from './tokens.ts';

export type Block =
  | { type: 'heading'; level: number; text: string; page: number | null }
  | { type: 'paragraph'; text: string; page: number | null }
  | { type: 'table'; markdown: string; page: number | null };

export interface ChunkDraft {
  index: number;
  text: string;
  headingPath: string;
  pageStart: number | null;
  pageEnd: number | null;
  tokenCount: number;
}

export interface DroppedText {
  reason: 'repeated-header-footer' | 'empty';
  text: string;
  occurrences: number;
}

export interface ChunkOptions {
  targetTokens: number;
  maxTokens: number;
  overlapTokens: number;
  pageCount: number;
}

export const DEFAULT_CHUNKING = { targetTokens: 400, maxTokens: 600, overlapTokens: 60 } as const;

interface Piece {
  text: string;
  tokens: number;
  page: number | null;
  kind: 'text' | 'table';
}

/**
 * Splits parsed blocks into chunks: by heading first, then paragraph, then sentence, never inside a word.
 * Tables stay whole when they fit; larger tables split by rows with the header repeated.
 */
export function chunkBlocks(blocks: Block[], options: Partial<ChunkOptions> = {}) {
  const o = { ...DEFAULT_CHUNKING, pageCount: 0, ...options };
  const dropped: DroppedText[] = [];
  const kept = keepBareHeadings(dropRepeatedLines(blocks, o.pageCount, dropped));

  const chunks: ChunkDraft[] = [];
  const headings: { level: number; text: string }[] = [];
  let current: Piece[] = [];

  const headingPath = () => headings.map((h) => h.text).join(' > ');
  const currentTokens = () => countTokens(joinPieces(current));

  const flush = (withOverlap: boolean): Piece | null => {
    if (current.length === 0) return null;
    const text = joinPieces(current).trim();
    const last = current[current.length - 1];
    if (isEmptyText(text)) {
      dropped.push({ reason: 'empty', text, occurrences: 1 });
    } else {
      const pages = current.map((p) => p.page).filter((p): p is number => p !== null);
      chunks.push({
        index: chunks.length,
        text,
        headingPath: headingPath(),
        pageStart: pages.length ? Math.min(...pages) : null,
        pageEnd: pages.length ? Math.max(...pages) : null,
        tokenCount: countTokens(text),
      });
    }
    current = [];
    if (!withOverlap || !last || last.kind !== 'text') return null;
    const tail = tailSentences(last.text, o.overlapTokens);
    return tail ? { text: tail, tokens: countTokens(tail), page: last.page, kind: 'text' } : null;
  };

  const add = (piece: Piece) => {
    if (current.length > 0 && currentTokens() + piece.tokens > o.targetTokens) {
      const overlap = flush(true);
      if (overlap && piece.kind === 'text' && overlap.tokens + piece.tokens <= o.maxTokens)
        current.push(overlap);
    }
    current.push(piece);
  };

  for (const block of kept) {
    if (block.type === 'heading') {
      flush(false);
      while (headings.length && (headings[headings.length - 1]?.level ?? 0) >= block.level) headings.pop();
      headings.push({ level: block.level, text: block.text.trim() });
      continue;
    }
    const pieces =
      block.type === 'table'
        ? splitTable(block.markdown.trim(), block.page, o.targetTokens, o.maxTokens)
        : splitText(block.text.trim(), block.page, o.targetTokens, o.maxTokens);
    for (const piece of pieces) add(piece);
  }
  flush(false);
  return { chunks, dropped };
}

/** Text sent to the embedding model: document name and heading path give the chunk context. */
export function embeddingText(documentName: string, headingPath: string, text: string): string {
  return [documentName, headingPath, '', text].filter((line, i) => i !== 1 || line).join('\n');
}

function joinPieces(pieces: Piece[]): string {
  return pieces.map((p) => p.text).join('\n\n');
}

function isEmptyText(text: string): boolean {
  return !/[\p{L}\p{N}]/u.test(text);
}

function splitText(text: string, page: number | null, target: number, max: number): Piece[] {
  if (!text) return [];
  const tokens = countTokens(text);
  if (tokens <= max) return [{ text, tokens, page, kind: 'text' }];
  const out: Piece[] = [];
  let buffer = '';
  for (const sentence of splitSentences(text)) {
    for (const part of countTokens(sentence) > max ? splitWords(sentence, target) : [sentence]) {
      const candidate = buffer ? `${buffer} ${part}` : part;
      if (buffer && countTokens(candidate) > target) {
        out.push({ text: buffer, tokens: countTokens(buffer), page, kind: 'text' });
        buffer = part;
      } else {
        buffer = candidate;
      }
    }
  }
  if (buffer) out.push({ text: buffer, tokens: countTokens(buffer), page, kind: 'text' });
  return out;
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?。！？])\s+|\n+/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Last resort for a single huge sentence: windows of whole words. */
function splitWords(text: string, target: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let buffer: string[] = [];
  for (const word of words) {
    buffer.push(word);
    if (countTokens(buffer.join(' ')) > target && buffer.length > 1) {
      buffer.pop();
      out.push(buffer.join(' '));
      buffer = [word];
    }
  }
  if (buffer.length) out.push(buffer.join(' '));
  return out;
}

function splitTable(markdown: string, page: number | null, target: number, max: number): Piece[] {
  if (!markdown) return [];
  const tokens = countTokens(markdown);
  if (tokens <= max) return [{ text: markdown, tokens, page, kind: 'table' }];
  const lines = markdown.split('\n');
  const hasHeader = lines.length > 2 && /^\|?\s*:?-{3,}/.test(lines[1] ?? '');
  const header = hasHeader ? lines.slice(0, 2) : [];
  const rows = hasHeader ? lines.slice(2) : lines;
  const out: Piece[] = [];
  let group: string[] = [];
  const emit = () => {
    if (!group.length) return;
    const text = [...header, ...group].join('\n');
    out.push({ text, tokens: countTokens(text), page, kind: 'table' });
    group = [];
  };
  for (const row of rows) {
    if (countTokens([...header, row].join('\n')) > max) {
      emit();
      for (const part of splitWords(row, target))
        out.push({ text: part, tokens: countTokens(part), page, kind: 'text' });
      continue;
    }
    if (group.length && countTokens([...header, ...group, row].join('\n')) > target) emit();
    group.push(row);
  }
  emit();
  return out;
}

function tailSentences(text: string, budget: number): string {
  const sentences = splitSentences(text);
  const tail: string[] = [];
  for (let i = sentences.length - 1; i >= 0; i--) {
    const candidate = [sentences[i], ...tail].join(' ');
    if (countTokens(candidate) > budget) break;
    tail.unshift(sentences[i] as string);
  }
  return tail.join(' ');
}

/**
 * A heading with no text and no sub-headings under it (a one-line slide, an image whose only line
 * OCR reads as a title) is real content, so it is kept as a paragraph under its own path.
 */
function keepBareHeadings(blocks: Block[]): Block[] {
  const out: Block[] = [];
  blocks.forEach((b, i) => {
    out.push(b);
    if (b.type !== 'heading') return;
    const next = blocks[i + 1];
    const bare = next === undefined || (next.type === 'heading' && next.level <= b.level);
    if (bare) out.push({ type: 'paragraph', text: b.text, page: b.page });
  });
  return out;
}

/**
 * Drops short lines that repeat on most pages (running headers, footers, page numbers).
 * Only the first and last line of a page are candidates, so body text that merely
 * looks alike (such as "Step 3 of the setup") is never removed.
 */
function dropRepeatedLines(blocks: Block[], pageCount: number, dropped: DroppedText[]): Block[] {
  if (pageCount < 3) return blocks;
  const key = (t: string) => t.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\d+/g, '#');
  const byPage = new Map<number, number[]>();
  blocks.forEach((b, i) => {
    if (b.type === 'paragraph' && b.page !== null) byPage.set(b.page, [...(byPage.get(b.page) ?? []), i]);
  });
  const candidates = new Set<number>();
  for (const indexes of byPage.values()) {
    for (const i of [indexes[0], indexes[indexes.length - 1]]) {
      if (i === undefined) continue;
      const b = blocks[i];
      if (b?.type === 'paragraph' && b.text.length <= 120) candidates.add(i);
    }
  }
  const pagesByKey = new Map<string, Set<number>>();
  for (const i of candidates) {
    const b = blocks[i] as Extract<Block, { type: 'paragraph' }>;
    const pages = pagesByKey.get(key(b.text)) ?? new Set<number>();
    pages.add(b.page as number);
    pagesByKey.set(key(b.text), pages);
  }
  const threshold = Math.max(3, Math.ceil(pageCount * 0.5));
  const repeated = new Set([...pagesByKey].filter(([, pages]) => pages.size >= threshold).map(([k]) => k));
  if (repeated.size === 0) return blocks;
  const counts = new Map<string, { text: string; n: number }>();
  const kept = blocks.filter((b, i) => {
    if (!candidates.has(i) || b.type !== 'paragraph' || !repeated.has(key(b.text))) return true;
    const entry = counts.get(key(b.text)) ?? { text: b.text, n: 0 };
    entry.n++;
    counts.set(key(b.text), entry);
    return false;
  });
  for (const { text, n } of counts.values())
    dropped.push({ reason: 'repeated-header-footer', text, occurrences: n });
  return kept;
}
