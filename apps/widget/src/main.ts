import { AskDocs, AskDocsError, type Source } from '@askdocs/sdk';
import { renderAnswer } from './render.ts';
import { STYLES } from './styles.ts';

interface Turn {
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

interface Saved {
  conversationId?: string;
  visitorId: string;
  turns: Turn[];
}

const MAX_SAVED_TURNS = 30;

function storage(kind: 'local' | 'session'): Storage | null {
  try {
    const s = kind === 'local' ? window.localStorage : window.sessionStorage;
    const probe = '__askdocs__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null; // Private mode or blocked storage: the widget still works, it just forgets on reload.
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

function randomId(): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

async function start(script: HTMLScriptElement) {
  const key = script.dataset.key ?? '';
  const baseUrl = new URL(script.src, window.location.href).origin;
  const client = new AskDocs({ apiKey: key, baseUrl, maxRetries: 1 });
  const config = await client.widgetConfig();

  const store = storage('local');
  const session = storage('session');
  const storeKey = `askdocs:${key.slice(0, 16)}`;
  let saved: Saved = { visitorId: randomId(), turns: [] };
  try {
    const raw = store?.getItem(storeKey);
    if (raw) saved = { ...saved, ...(JSON.parse(raw) as Saved) };
  } catch {
    // Corrupt saved data: start fresh.
  }
  // An answer cut off by a page change is shown as stopped, not as forever streaming.
  for (const t of saved.turns) if (t.state === 'streaming') t.state = 'stopped';
  const persist = () => {
    try {
      store?.setItem(storeKey, JSON.stringify({ ...saved, turns: saved.turns.slice(-MAX_SAVED_TURNS) }));
    } catch {
      // Storage full: keep going without saving.
    }
  };

  const host = el('div', { 'data-askdocs': '' });
  const root = host.attachShadow({ mode: 'open' });
  const style = el('style');
  style.textContent = STYLES;

  const launcher = el('button', {
    class: 'launcher',
    type: 'button',
    'aria-label': `Open chat with ${config.assistantName}`,
    'aria-expanded': 'false',
  });
  launcher.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

  const panel = el('section', {
    class: 'panel',
    role: 'dialog',
    'aria-label': config.assistantName,
    hidden: '',
  });
  const header = el('div', { class: 'header' });
  const title = el('h2', {}, config.assistantName);
  const close = el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close chat' }, '✕');
  header.append(title, close);
  const log = el('div', { class: 'log', role: 'log', 'aria-live': 'polite' });
  const form = el('form');
  const label = el('label', { class: 'sr', for: 'askdocs-input' }, 'Your question');
  const input = el('textarea', {
    id: 'askdocs-input',
    rows: '1',
    maxlength: '2000',
    placeholder: 'Ask a question…',
  });
  const send = el('button', { class: 'send', type: 'submit' }, 'Send');
  form.append(label, input, send);
  panel.append(header, log, form);
  root.append(style, launcher, panel);
  document.body.append(host);

  let controller: AbortController | null = null;

  function renderTurn(turn: Turn): HTMLElement {
    const wrap = el('div');
    wrap.append(el('div', { class: 'msg user' }, turn.question));
    const bot = el('div', { class: 'msg bot', 'data-testid': 'widget-answer' });
    if (turn.answer) bot.append(renderAnswer(turn.answer));
    else if (turn.state === 'streaming') bot.append(el('span', { class: 'typing' }, 'Thinking…'));
    if (turn.state === 'error') {
      const p = el('p', { class: 'error' }, `${turn.error ?? 'Something went wrong.'} `);
      const retry = el('button', { type: 'button' }, 'Retry');
      retry.addEventListener('click', () => void ask(turn.question, turn));
      const meta = el('div', { class: 'meta' });
      meta.append(retry);
      bot.append(p, meta);
    }
    if (turn.state === 'stopped') bot.append(el('div', { class: 'meta' }, 'Stopped.'));
    if (turn.uncited)
      bot.append(
        el('div', { class: 'meta', 'data-testid': 'widget-uncited' }, 'No source was cited for this answer.'),
      );
    if (turn.sources.length) {
      const src = el('div', { class: 'sources', 'data-testid': 'widget-sources' });
      src.append(el('strong', {}, 'Sources'));
      for (const s of turn.sources)
        src.append(el('div', {}, `[${s.number}] ${s.document}${s.page ? `, page ${s.page}` : ''}`));
      bot.append(src);
    }
    if (turn.state === 'done' && turn.messageId) {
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
        b.addEventListener('click', () => {
          turn.rating = rating;
          persist();
          redraw();
          client.feedback(turn.messageId as string, rating).catch(() => undefined);
        });
        meta.append(b);
      }
      bot.append(meta);
    }
    wrap.append(bot);
    return wrap;
  }

  function redraw() {
    log.replaceChildren();
    const welcome = el('div', { class: 'msg bot' });
    welcome.append(renderAnswer(config.welcomeMessage));
    log.append(welcome);
    if (config.offline)
      log.append(
        el(
          'div',
          { class: 'meta', 'data-testid': 'widget-offline' },
          'Offline demo mode: answers are quoted passages from the documents, not written by an AI.',
        ),
      );
    if (saved.turns.length === 0 && config.suggestedQuestions.length) {
      const list = el('div', { class: 'suggestions' });
      for (const q of config.suggestedQuestions) {
        const b = el('button', { type: 'button' }, q);
        b.addEventListener('click', () => void ask(q));
        list.append(b);
      }
      log.append(list);
    }
    for (const t of saved.turns) log.append(renderTurn(t));
    log.scrollTop = log.scrollHeight;
    const busy = controller !== null;
    send.textContent = busy ? 'Stop' : 'Send';
    send.className = busy ? 'send stop' : 'send';
    send.type = busy ? 'button' : 'submit';
  }

  async function ask(question: string, existing?: Turn) {
    const q = question.trim();
    if (!q || controller) return;
    const turn: Turn = existing ?? { question: q, answer: '', sources: [], state: 'streaming' };
    Object.assign(turn, { answer: '', sources: [], uncited: false, state: 'streaming', error: undefined });
    if (!existing) saved.turns.push(turn);
    controller = new AbortController();
    redraw();
    try {
      for await (const event of client.stream(q, {
        conversationId: saved.conversationId,
        visitorId: saved.visitorId,
        signal: controller.signal,
      })) {
        if (event.type === 'start') {
          saved.conversationId = event.conversationId;
          turn.messageId = event.messageId;
        } else if (event.type === 'delta') turn.answer += event.text;
        else if (event.type === 'sources') turn.sources = event.sources;
        else if (event.type === 'done') {
          turn.state = 'done';
          turn.uncited = event.uncited === true;
        }
        redraw();
      }
      if (turn.state === 'streaming') turn.state = 'done';
    } catch (err) {
      if (controller?.signal.aborted) turn.state = 'stopped';
      else {
        turn.state = 'error';
        turn.error = err instanceof AskDocsError ? err.message : 'Could not reach the assistant.';
      }
    } finally {
      controller = null;
      persist();
      redraw();
    }
  }

  function setOpen(open: boolean) {
    panel.hidden = !open;
    launcher.setAttribute('aria-expanded', String(open));
    launcher.setAttribute('aria-label', open ? 'Close chat' : `Open chat with ${config.assistantName}`);
    try {
      session?.setItem(`${storeKey}:open`, open ? '1' : '0');
    } catch {
      // ignore
    }
    if (open) {
      redraw();
      input.focus();
    } else launcher.focus();
  }

  launcher.addEventListener('click', () => setOpen(panel.hasAttribute('hidden')));
  close.addEventListener('click', () => setOpen(false));
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setOpen(false);
  });
  send.addEventListener('click', (e) => {
    if (controller) {
      e.preventDefault();
      controller.abort();
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = input.value;
    input.value = '';
    void ask(q);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  if (session?.getItem(`${storeKey}:open`) === '1') setOpen(true);
}

/** Entry point. Any failure is contained: the host website must keep working. */
function boot() {
  try {
    const w = window as unknown as { __askdocsLoaded?: boolean };
    if (w.__askdocsLoaded) return;
    w.__askdocsLoaded = true;
    const script =
      (document.currentScript as HTMLScriptElement | null) ??
      document.querySelector<HTMLScriptElement>('script[data-key][src*="widget.js"]');
    if (!script?.dataset.key) {
      console.warn('[askdocs] Missing data-key on the widget script tag.');
      return;
    }
    const go = () =>
      start(script).catch((err) => {
        console.warn('[askdocs] The chat widget could not start:', err instanceof Error ? err.message : err);
      });
    if (document.body) void go();
    else document.addEventListener('DOMContentLoaded', () => void go(), { once: true });
  } catch (err) {
    console.warn('[askdocs] The chat widget could not start:', err);
  }
}

boot();
