/**
 * Turns model output into plain data for safe rendering: paragraphs and lists made of text, bold,
 * https links, citations and line breaks. Nothing here is HTML, so renderers create text nodes only
 * and a model can never inject markup or scripts.
 */
export type Inline =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'link'; text: string; href: string }
  | { type: 'cite'; number: number }
  | { type: 'br' };

export type Block = { type: 'p'; content: Inline[] } | { type: 'ul' | 'ol'; items: Inline[][] };

const LIST_ITEM = /^\s*(?:[-*•]|(\d{1,3})[.)])\s+(.*)$/;

export function formatAnswer(text: string): Block[] {
  const blocks: Block[] = [];
  for (const para of text.replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = para.split('\n').filter((l) => l.trim() !== '');
    if (lines.length === 0) continue;
    let i = 0;
    let buffer: string[] = [];
    const flush = () => {
      if (buffer.length) blocks.push({ type: 'p', content: inlineLines(buffer) });
      buffer = [];
    };
    while (i < lines.length) {
      const m = LIST_ITEM.exec(lines[i] as string);
      if (!m) {
        buffer.push(lines[i] as string);
        i++;
        continue;
      }
      flush();
      const ordered = m[1] !== undefined;
      const items: Inline[][] = [];
      while (i < lines.length) {
        const item = LIST_ITEM.exec(lines[i] as string);
        if (!item || (item[1] !== undefined) !== ordered) break;
        items.push(inline(item[2] as string));
        i++;
      }
      blocks.push({ type: ordered ? 'ol' : 'ul', items });
    }
    flush();
  }
  return blocks;
}

function inlineLines(lines: string[]): Inline[] {
  const out: Inline[] = [];
  lines.forEach((line, idx) => {
    if (idx > 0) out.push({ type: 'br' });
    out.push(...inline(line));
  });
  return out;
}

const TOKEN =
  /\*\*([^*]+)\*\*|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)|\[(\d{1,3})\]|(https:\/\/[^\s<>"')\]]*[^\s<>"')\].,;:!?])/g;

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  const pushText = (t: string) => {
    // A citation sits on its word: "Ollenquist [1]." reads "Ollenquist¹.", with no space before the full stop.
    const prev = out.at(-1);
    const value = prev?.type === 'cite' ? t.replace(/^\s+(?=[.,;:!?)]|$)/, '') : t;
    if (value) out.push({ type: 'text', text: value });
  };
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) pushText(text.slice(last, m.index));
    if (m[1] !== undefined) out.push({ type: 'bold', text: m[1] });
    else if (m[2] !== undefined && m[3] !== undefined) out.push({ type: 'link', text: m[2], href: m[3] });
    else if (m[4] !== undefined) {
      const prev = out.at(-1);
      if (prev?.type === 'text') {
        prev.text = prev.text.trimEnd();
        if (!prev.text) out.pop();
      }
      out.push({ type: 'cite', number: Number(m[4]) });
    } else if (m[5] !== undefined) out.push({ type: 'link', text: m[5], href: m[5] });
    last = m.index + m[0].length;
  }
  if (last < text.length) pushText(text.slice(last));
  return out;
}
