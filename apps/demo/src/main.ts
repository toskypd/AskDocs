// The no-server demo: replays answers saved from a real run, drawn with the widget's own code and styles.
// It loads only files from this site (answers.json, the documents, its script and styles).
import type { Source } from '@askdocs/sdk';
import { el, renderTurn, type Turn } from '../../widget/src/turn.ts';
import {
  type DemoData,
  type DemoQuestion,
  docLink,
  FEATURED,
  matchesLabel,
  QUESTION_GROUPS,
  replayPlan,
  searchQuestions,
  validateDemoData,
} from './data.ts';

const BASE = import.meta.env.BASE_URL;
const MAX_RESULTS = 8;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const REPO = 'https://github.com/toskypd/AskDocs';
const NOT_SAVED = 'This question is not in the saved demo.';

async function load(): Promise<DemoData> {
  const res = await fetch(`${BASE}answers.json`);
  if (!res.ok) throw new Error(`answers.json: HTTP ${res.status}`);
  return validateDemoData(await res.json());
}

function showRun(data: DemoData) {
  const { run } = data;
  if (data.sample) {
    byId('sample-banner').hidden = false;
    document.title = `[SAMPLE DATA] ${document.title}`;
  }
  byId('run-date').textContent = run.date;
  byId('question-count').textContent = String(data.questions.length);
  for (const n of document.querySelectorAll('.run-date-copy')) n.textContent = run.date;
  // Straight from the data file, never typed by hand.
  const stat = (id: string, [a, b]: [number, number]) =>
    byId(id).replaceChildren(String(a), el('span', { class: 'stat-of' }, ` of ${b}`));
  stat('score-supported', run.totals.supported);
  stat('score-notfound', run.totals.correctNotFound);
  stat('score-tricks', run.totals.tricksResisted);
  byId('run-details').textContent =
    `Run of ${run.date} at commit ${run.commit.slice(0, 7)}. Answers: ${run.models.chat}. ` +
    `Follow-up rewriting: ${run.models.rewrite}. Search: ${run.models.embedding} with the ` +
    `${run.models.reranker} reranker. Judge: ${run.models.judge}.`;
}

/** The chat panel, inside a shadow root with the real widget's stylesheet. */
function createChat(host: HTMLElement) {
  const root = host.attachShadow({ mode: 'open' });
  for (const file of ['widget.css', 'chat.css'])
    root.append(el('link', { rel: 'stylesheet', href: `${BASE}${file}` }));
  const panel = el('div', { class: 'panel embedded' });
  const header = el('div', { class: 'header' });
  header.append(el('h2', {}, 'Fernhollow Assistant'), el('span', { class: 'badge' }, 'Saved answers'));
  const log = el('div', { class: 'log', role: 'log', 'aria-live': 'polite', 'data-testid': 'log' });
  const bar = el('div', { class: 'replay-bar' });
  const skip = el(
    'button',
    { type: 'button', class: 'send', 'data-testid': 'skip' },
    'Show the whole answer',
  );
  bar.hidden = true;
  bar.append(skip);
  panel.append(header, log, bar);
  root.append(panel);
  return { log, skip, bar };
}

function ownDocsLine(): HTMLElement {
  const line = el(
    'div',
    { class: 'meta cta', 'data-testid': 'demo-cta' },
    'Want this on your own documents? ',
  );
  line.append(el('a', { href: REPO, target: '_blank', rel: 'noopener' }, 'View on GitHub'));
  return line;
}

function renderSource(s: Source & { snippet: string }): Node {
  const link = docLink(s.document, s.page);
  const item = el('div', { class: 'source', 'data-testid': 'demo-source' });
  const line = el('div', { class: 'source-line' });
  line.append(
    el(
      'span',
      { 'data-testid': 'source-name' },
      `[${s.number}] ${s.document}${s.page ? `, page ${s.page}` : ''}`,
    ),
    ' ',
  );
  const a = el('a', { href: `${BASE}${link.href}`, 'data-testid': 'source-link' }, link.label);
  if (link.download) a.setAttribute('download', s.document);
  else {
    a.target = '_blank';
    a.rel = 'noopener';
  }
  line.append(a);
  item.append(line, el('div', { class: 'preview', 'data-testid': 'source-preview' }, s.snippet));
  return item;
}

function start(data: DemoData) {
  showRun(data);
  const { log, skip, bar } = createChat(byId('chat'));
  let cancel: (() => void) | null = null;

  const buttons = new Map<string, HTMLButtonElement>();
  const markCurrent = (q: DemoQuestion | null) => {
    for (const [text, b] of buttons)
      if (text === q?.question) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
  };

  /** Shows a saved answer: replayed, or at once when `instant` (the first answer, or reduced motion). */
  function play(q: DemoQuestion, instant = false) {
    cancel?.();
    markCurrent(q);
    log.replaceChildren();
    // A follow-up only makes sense with the turn before it, so that turn is always shown first.
    if (q.history.length) {
      log.append(
        el('div', { class: 'meta earlier' }, 'Earlier in this conversation (part of the test question):'),
      );
      for (let i = 0; i < q.history.length; i += 2) {
        const user = q.history[i];
        const bot = q.history[i + 1];
        log.append(
          renderTurn({
            question: user?.content ?? '',
            answer: bot?.content ?? '',
            sources: [],
            state: 'done',
          }),
        );
      }
    }
    const turn: Turn = { question: q.question, answer: '', sources: [], state: 'streaming' };
    const slot = el('div', { 'data-testid': 'demo-turn', 'data-question-id': q.id });
    log.append(slot);
    const draw = () => {
      slot.replaceChildren(
        renderTurn(turn, { renderSource: (s) => renderSource(s as Source & { snippet: string }) }),
      );
      log.scrollTop = log.scrollHeight;
    };
    const finish = () => {
      for (const t of timers) clearTimeout(t);
      cancel = null;
      bar.hidden = true;
      turn.answer = q.answer;
      turn.sources = q.sources;
      turn.uncited = q.uncited;
      turn.state = 'done';
      draw();
      const notes = el('div', { class: 'meta notes', 'data-testid': 'demo-notes' });
      notes.append(el('span', {}, `The real answer took ${seconds(q.ms)}.`));
      if (q.notFound) notes.append(el('span', {}, ' The documents do not cover this, so it said so.'));
      slot.append(notes);
      if (q.miss) {
        const miss = el('div', { class: 'miss', 'data-testid': 'demo-miss' });
        miss.append(el('strong', {}, 'Counted as a miss in the test run. '), q.miss.reason);
        slot.append(miss);
      }
      slot.append(ownDocsLine());
    };
    const steps = replayPlan(q.answer, q.ms, instant || reducedMotion());
    const timers: ReturnType<typeof setTimeout>[] = [];
    draw();
    if (steps.length === 1 && steps[0]?.at === 0) {
      finish();
      return;
    }
    bar.hidden = false;
    steps.forEach((step, i) => {
      timers.push(
        setTimeout(() => {
          if (i === steps.length - 1) finish();
          else {
            turn.answer = step.text;
            draw();
          }
        }, step.at),
      );
    });
    cancel = () => {
      for (const t of timers) clearTimeout(t);
      bar.hidden = true;
      cancel = null;
    };
    skip.onclick = () => {
      finish();
      // Keep keyboard users in the answer area after skipping.
      log.focus();
    };
  }

  const choose = (q: DemoQuestion) => {
    play(q);
    // Bring the chat into view (on a phone it is above the questions), with its saved-answers note.
    const box = byId('chat').getBoundingClientRect();
    if (box.top < 0 || box.top > window.innerHeight * 0.6)
      document
        .querySelector('.chat-column')
        ?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  };
  log.tabIndex = -1;

  const featured = byId('featured');
  const find = (text: string) => data.questions.find((x) => x.question === text) as DemoQuestion;
  for (const [i, group] of QUESTION_GROUPS.entries()) {
    const id = `group-${i}`;
    const box = el('div', { class: 'group', role: 'group', 'aria-labelledby': id });
    box.append(el('h3', { id, class: 'group-label' }, group.label));
    for (const text of group.questions) {
      const b = el('button', { type: 'button', class: 'question', 'data-testid': 'featured-question' }, text);
      b.addEventListener('click', () => choose(find(text)));
      buttons.set(text, b);
      box.append(b);
    }
    featured.append(box);
  }
  // The first answer is already open, shown whole rather than replayed.
  play(find(FEATURED[0] as string), true);

  /** No saved question matches: the old answer goes, so nothing on screen looks like an answer to it. */
  const clearChat = () => {
    cancel?.();
    markCurrent(null);
    log.replaceChildren(el('div', { class: 'meta', 'data-testid': 'demo-cleared' }, NOT_SAVED));
  };

  const input = byId<HTMLInputElement>('search');
  const results = byId('results');
  const noMatch = byId('no-match');
  const hint = byId('search-hint');
  const others = data.questions.length - FEATURED.length;
  hint.textContent = `${others} more saved questions`;
  const search = () => {
    const found = searchQuestions(data.questions, input.value, FEATURED);
    results.replaceChildren();
    const none = Boolean(input.value.trim()) && found.length === 0;
    noMatch.hidden = !none;
    if (none) clearChat();
    hint.textContent = input.value.trim()
      ? found.length
        ? matchesLabel(found.length)
        : ''
      : `${others} more saved questions`;
    for (const q of found.slice(0, MAX_RESULTS)) {
      const li = el('li');
      const label = q.history.length
        ? `${q.question} (follow-up to "${q.history[0]?.content ?? ''}")`
        : q.question;
      const b = el('button', { type: 'button', class: 'result', 'data-testid': 'search-result' }, label);
      b.addEventListener('click', () => choose(q));
      li.append(b);
      results.append(li);
    }
  };
  input.addEventListener('input', search);
  // Someone may have typed before the saved answers arrived (on a slow connection): search for it now.
  if (input.value.trim()) search();
}

load()
  .then(start)
  .catch((err) => {
    byId('chat').textContent = `The saved answers could not be loaded (${(err as Error).message}).`;
  });
