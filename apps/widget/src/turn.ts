import type { Source } from '@askdocs/sdk';
import { renderAnswer } from './render.ts';

/** One question and its answer, as the widget shows it. Also used by the demo page's replay. */
export interface Turn {
  question: string;
  answer: string;
  sources: Source[];
  /** The answer cited no source. */
  uncited?: boolean;
  messageId?: string;
  state: 'done' | 'error' | 'stopped' | 'streaming';
  error?: string;
  rating?: 'up' | 'down';
}

export interface TurnHooks {
  /** Shows a Retry button on an error. */
  onRetry?: () => void;
  /** Shows "Helpful?" buttons once the answer is done. */
  onRate?: (rating: 'up' | 'down') => void;
  /** Draws one source; the default is "[1] file.pdf, page 2". */
  renderSource?: (source: Source) => Node;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

const sourceLine = (s: Source) =>
  el('div', {}, `[${s.number}] ${s.document}${s.page ? `, page ${s.page}` : ''}`);

/** Builds one turn: the question, the answer (as text nodes only), notes, sources and feedback. */
export function renderTurn(turn: Turn, hooks: TurnHooks = {}): HTMLElement {
  // A column of its own, so the question can sit on the right and the answer on the left.
  const wrap = el('div', { class: 'turn' });
  wrap.append(el('div', { class: 'msg user' }, turn.question));
  const bot = el('div', { class: 'msg bot', 'data-testid': 'widget-answer' });
  if (turn.answer) bot.append(renderAnswer(turn.answer));
  else if (turn.state === 'streaming') bot.append(el('span', { class: 'typing' }, 'Thinking…'));
  if (turn.state === 'error') {
    const p = el('p', { class: 'error' }, `${turn.error ?? 'Something went wrong.'} `);
    bot.append(p);
    if (hooks.onRetry) {
      const retry = el('button', { type: 'button' }, 'Retry');
      retry.addEventListener('click', hooks.onRetry);
      const meta = el('div', { class: 'meta' });
      meta.append(retry);
      bot.append(meta);
    }
  }
  if (turn.state === 'stopped') bot.append(el('div', { class: 'meta' }, 'Stopped.'));
  if (turn.uncited)
    bot.append(
      el('div', { class: 'meta', 'data-testid': 'widget-uncited' }, 'No source was cited for this answer.'),
    );
  if (turn.sources.length) {
    const src = el('div', { class: 'sources', 'data-testid': 'widget-sources' });
    src.append(el('strong', {}, 'Sources'));
    for (const s of turn.sources) src.append((hooks.renderSource ?? sourceLine)(s));
    bot.append(src);
  }
  if (turn.state === 'done' && turn.messageId && hooks.onRate) {
    const meta = el('div', { class: 'meta' }, 'Helpful?');
    for (const rating of ['up', 'down'] as const) {
      const b = el(
        'button',
        {
          type: 'button',
          'aria-label': rating === 'up' ? 'Helpful' : 'Not helpful',
          'aria-pressed': String(turn.rating === rating),
        },
        rating === 'up' ? '👍' : '👎',
      );
      const rate = hooks.onRate;
      b.addEventListener('click', () => rate(rating));
      meta.append(b);
    }
    bot.append(meta);
  }
  wrap.append(bot);
  return wrap;
}
