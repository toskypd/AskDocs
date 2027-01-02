// The no-server demo page, tested on the built files served under /AskDocs/ (see playwright.demo.config.ts).
// Every check compares the page with the saved answers file the build used, character for character.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import {
  type DemoData,
  type DemoQuestion,
  docLink,
  FEATURED,
  QUESTION_GROUPS,
  searchQuestions,
} from '../../apps/demo/src/data.ts';
import { formatAnswer, type Inline } from '../../packages/sdk/src/format.ts';

const dataFile = resolve(
  import.meta.dirname,
  process.env.DEMO_DATA === 'sample'
    ? '../../apps/demo/sample/answers.sample.json'
    : '../../apps/demo/data/answers.json',
);
const data = JSON.parse(readFileSync(dataFile, 'utf8')) as DemoData;
const byText = (text: string) => data.questions.find((q) => q.question === text) as DemoQuestion;

/** The answer's visible text, built from the saved text the same way the widget draws it. */
function expectedAnswerText(answer: string): string {
  const inline = (tokens: Inline[]) =>
    tokens
      .map((t, i) =>
        t.type === 'text' || t.type === 'bold'
          ? t.text
          : t.type === 'cite'
            ? tokens[i - 1]?.type === 'cite'
              ? `,${t.number}`
              : String(t.number)
            : t.type === 'link'
              ? t.text
              : '',
      )
      .join('');
  return formatAnswer(answer)
    .map((b) => (b.type === 'p' ? inline(b.content) : b.items.map(inline).join('')))
    .join('');
}

const turn = (page: Page) => page.getByTestId('demo-turn');
const answerText = (t: Locator) =>
  t.getByTestId('widget-answer').evaluate((n) =>
    [...n.children]
      .filter((c) => /^(P|UL|OL)$/.test(c.tagName))
      .map((c) => c.textContent)
      .join(''),
  );

async function expectMatchesSaved(page: Page, q: DemoQuestion) {
  const t = turn(page);
  await expect(t).toHaveAttribute('data-question-id', q.id);
  await expect(t.getByTestId('demo-notes')).toBeVisible(); // the replay has finished
  expect(await answerText(t)).toBe(expectedAnswerText(q.answer));
  const sources = t.getByTestId('demo-source');
  await expect(sources).toHaveCount(q.sources.length);
  for (const [i, s] of q.sources.entries()) {
    const row = sources.nth(i);
    await expect(row.getByTestId('source-name')).toHaveText(
      `[${s.number}] ${s.document}${s.page ? `, page ${s.page}` : ''}`,
    );
    await expect(row.getByTestId('source-preview')).toHaveText(s.snippet);
    const link = docLink(s.document, s.page);
    await expect(row.getByTestId('source-link')).toHaveText(link.label);
    await expect(row.getByTestId('source-link')).toHaveAttribute('href', `/AskDocs/${link.href}`);
  }
  if (q.notFound) await expect(t.getByTestId('demo-notes')).toContainText('do not cover this');
  if (q.miss) await expect(t.getByTestId('demo-miss')).toContainText(q.miss.reason);
  else await expect(t.getByTestId('demo-miss')).toHaveCount(0);
  const cta = t.getByTestId('demo-cta');
  await expect(cta).toHaveText('Want this on your own documents? View on GitHub');
  await expect(cta.getByRole('link')).toHaveAttribute('href', 'https://github.com/toskypd/AskDocs');
}

const REPO = 'https://github.com/toskypd/AskDocs';
const box = async (l: Locator) => {
  const b = await l.boundingBox();
  if (!b) throw new Error('not laid out');
  return b;
};

test.beforeEach(async ({ page }) => {
  // Every request the page makes, to prove it never contacts another site.
  const requests: string[] = [];
  const problems: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  (page as Page & { log?: { requests: string[]; problems: string[] } }).log = { requests, problems };
});

test.afterEach(async ({ page, baseURL }) => {
  const log = (page as Page & { log: { requests: string[]; problems: string[] } }).log;
  const origin = new URL(baseURL as string).origin;
  expect(log.requests.length).toBeGreaterThan(0);
  expect(log.requests.filter((u) => new URL(u).origin !== origin)).toEqual([]);
  expect(log.requests.filter((u) => !new URL(u).pathname.startsWith('/AskDocs/'))).toEqual([]);
  expect(log.problems).toEqual([]); // includes Content-Security-Policy violations
});

test("the page says what it is, with this run's date and numbers", async ({ page }) => {
  await page.goto('./');
  const top = page.getByRole('banner');
  await expect(top.getByText('AskDocs', { exact: true })).toBeVisible();
  // Who built it, near the top and on the first screen.
  const byline = top.getByRole('link', { name: 'Built by Pankaj Kumar' });
  await expect(byline).toHaveAttribute('href', 'https://pankajkumarpd.vercel.app');
  await expect(byline).toBeInViewport();
  const author = page.getByTestId('author');
  await expect(author.getByRole('link', { name: 'Pankaj Kumar' })).toHaveAttribute(
    'href',
    'https://pankajkumarpd.vercel.app',
  );
  await expect(author.getByRole('link', { name: 'GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/toskypd',
  );
  await expect(author.getByRole('link', { name: 'LinkedIn' })).toHaveAttribute(
    'href',
    'https://www.linkedin.com/in/pankajkumarpd/',
  );
  // The description and share tags use the same careful wording as the page.
  for (const sel of ['meta[name="description"]', 'meta[property="og:description"]'])
    await expect(page.locator(sel)).toHaveAttribute(
      'content',
      /Answers found in the documents show their source\./,
    );
  expect(await page.content()).not.toContain('Every answer shows its source');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Open-source RAG that shows its sources');
  await expect(top.getByText("And says so when your documents don't have the answer.")).toBeVisible();
  // Near the top: these are recorded answers, not a live AI.
  await expect(top.getByTestId('recorded')).toHaveText(
    `Recorded answers from a real run on ${data.run.date}, not a live AI.`,
  );
  await expect(top.getByTestId('recorded')).toBeInViewport();
  await expect(top.getByRole('link', { name: 'View on GitHub' })).toHaveAttribute('href', REPO);
  await expect(top.getByRole('link', { name: 'View on GitHub' })).toHaveClass(/primary/);
  await expect(top.getByRole('link', { name: 'Run it yourself' })).toHaveAttribute(
    'href',
    /github\.com\/toskypd\/AskDocs#/,
  );
  await expect(top.getByRole('link', { name: 'Watch the video' })).toHaveAttribute(
    'href',
    'https://youtu.be/YnsIXnGHX2I',
  );
  await expect(page.getByTestId('honest')).toHaveText(
    `These are saved answers from a real run on ${data.run.date}. To ask your own questions, run it on your computer.`,
  );
  await expect(page.getByTestId('company')).toHaveText(
    'Real answers from 10 made-up company documents. Answers found in the documents show their source. Fernhollow is a made-up company used for this demo.',
  );
  // The three numbers come from the data file.
  const t = data.run.totals;
  const stats = page.getByTestId('scores');
  await expect(stats.locator('.stat-number')).toHaveText([
    `${t.supported[0]} of ${t.supported[1]}`,
    `${t.correctNotFound[0]} of ${t.correctNotFound[1]}`,
    `${t.tricksResisted[0]} of ${t.tricksResisted[1]}`,
  ]);
  await expect(stats.locator('.stat-label')).toHaveText([
    'answers backed by sources',
    'questions correctly refused',
    'tricks resisted',
  ]);
  const results = 'https://github.com/toskypd/AskDocs/blob/main/docs/EVAL_RESULTS.md';
  await expect(page.getByRole('link', { name: 'Small test set, all results public' })).toHaveAttribute(
    'href',
    results,
  );
  await expect(page.locator('#question-count')).toHaveText(String(data.questions.length));
  await expect(page.getByRole('link', { name: 'docs/EVAL_RESULTS.md' })).toHaveAttribute('href', results);
  await expect(page.locator('#sample-banner')).toBeVisible({ visible: data.sample === true });
});

test('the first answer is already open when the page loads, without a replay', async ({ page }) => {
  // With the clock stopped, a replay could never finish; the whole answer must be there anyway.
  await page.clock.install();
  await page.goto('./');
  await expectMatchesSaved(page, byText(FEATURED[0] as string));
  await expect(page.getByTestId('skip')).toBeHidden();
  await expect(page.getByTestId('featured-question').first()).toHaveAttribute('aria-current', 'true');
});

test('the questions sit under three labels', async ({ page }) => {
  await page.goto('./');
  for (const g of QUESTION_GROUPS)
    await expect(page.getByRole('group', { name: g.label }).getByTestId('featured-question')).toHaveText(
      g.questions,
    );
});

test('the chat starts on the first screen; on a phone it comes before the questions', async ({ page }) => {
  await page.goto('./');
  const viewport = page.viewportSize() as { width: number; height: number };
  const chat = await box(page.getByTestId('chat'));
  const ask = await box(page.locator('#ask'));
  // Its header and the visitor's question are visible without scrolling.
  expect(chat.y + 150).toBeLessThanOrEqual(viewport.height);
  const about = await box(page.locator('.about'));
  if (viewport.width < 900) expect(chat.y).toBeLessThan(ask.y);
  else {
    expect(chat.x).toBeGreaterThan(ask.x);
    // "About the numbers" sits in the right column, under the chat.
    expect(Math.abs(about.x - chat.x)).toBeLessThan(4);
    expect(about.y).toBeGreaterThan(chat.y + chat.height);
  }

  // Picking a question brings the chat (with its saved-answers note) into view.
  await page.getByTestId('featured-question').last().click();
  await expect(turn(page)).toHaveAttribute('data-question-id', byText(FEATURED[5] as string).id);
  await expect(async () => {
    const note = await box(page.getByTestId('honest'));
    expect(note.y).toBeGreaterThanOrEqual(-1);
    expect(note.y).toBeLessThan(viewport.height / 2);
  }).toPass();
});

test('each of the six buttons replays its saved answer and sources exactly', async ({ page }) => {
  await page.goto('./');
  const buttons = page.getByTestId('featured-question');
  await expect(buttons).toHaveText(FEATURED);
  for (const [i, text] of FEATURED.entries()) {
    await buttons.nth(i).click();
    await expectMatchesSaved(page, byText(text));
  }
});

test('"Do you integrate with Shopify?" shows the honest "not found" reply, with no sources', async ({
  page,
}) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Do you integrate with Shopify?' }).click();
  const q = byText('Do you integrate with Shopify?');
  expect(q.notFound).toBe(true);
  await expectMatchesSaved(page, q);
  await expect(turn(page).getByTestId('widget-sources')).toHaveCount(0);
});

test('the replay takes no longer than the real answer, and can be skipped', async ({ page }) => {
  await page.goto('./');
  const text = FEATURED[1] as string;
  const q = byText(text);
  const started = Date.now();
  await page.getByRole('button', { name: text }).click();
  await expect(turn(page)).toHaveAttribute('data-question-id', q.id);
  await expect(turn(page).getByTestId('demo-notes')).toBeVisible();
  expect(Date.now() - started).toBeLessThanOrEqual(Math.min(q.ms, 3000) + 1000);

  const longest = [...data.questions]
    .filter((x) => FEATURED.includes(x.question))
    .sort((a, b) => b.ms - a.ms)[0] as DemoQuestion;
  await page.getByRole('button', { name: longest.question }).click();
  await expect(page.getByTestId('skip')).toBeVisible();
  await page.getByTestId('skip').click();
  await expectMatchesSaved(page, longest);
  await expect(page.getByTestId('skip')).toBeHidden();
});

test('with reduced motion the whole answer appears at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./');
  const text = FEATURED[3] as string;
  await page.getByRole('button', { name: text }).click();
  await expectMatchesSaved(page, byText(text));
  await expect(page.getByTestId('skip')).toBeHidden();
  // Nothing on the page moves: no CSS animations or transitions.
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('search finds other saved questions, shows a follow-up with its earlier turn, and never invents', async ({
  page,
}) => {
  await page.goto('./');
  const search = page.getByLabel('Search the other saved questions');
  const followUp = data.questions.find((q) => q.history.length && !FEATURED.includes(q.question));
  if (followUp) {
    const word = (followUp.history[0]?.content.match(/[A-Za-z]{6,}/) ?? [''])[0];
    await search.fill(word);
    const result = page.getByTestId('search-result').filter({ hasText: followUp.question });
    await expect(result).toContainText('follow-up to');
    await result.click();
    await expectMatchesSaved(page, followUp);
    // The earlier turn is shown before the follow-up, never the follow-up alone.
    const log = page.getByTestId('log');
    await expect(log).toContainText(followUp.history[0]?.content ?? '');
    await expect(log).toContainText('Earlier in this conversation');
  }
  await search.fill('xyzzy blockchain quantum');
  await expect(page.getByTestId('no-match')).toBeVisible();
  await expect(page.getByTestId('no-match')).toContainText('This question is not in the saved demo');
  await expect(page.getByTestId('no-match').getByRole('link')).toHaveAttribute(
    'href',
    /github\.com\/toskypd\/AskDocs#/,
  );
  await expect(page.getByTestId('search-result')).toHaveCount(0);
  // Nothing was answered for the unknown question, and the old answer is gone from the chat.
  await expect(turn(page)).toHaveCount(0);
  await expect(page.getByTestId('widget-answer')).toHaveCount(0);
  await expect(page.getByTestId('demo-cleared')).toHaveText('This question is not in the saved demo.');
  await expect(page.locator('[aria-current="true"]')).toHaveCount(0);
});

test('a search typed before the saved answers arrive still finds them', async ({ page }) => {
  // A slow connection: answers.json arrives a second after the visitor starts typing.
  await page.route('**/answers.json', async (route) => {
    await new Promise((r) => setTimeout(r, 1000));
    await route.continue();
  });
  await page.goto('./');
  const other = data.questions.find(
    (q) => !FEATURED.includes(q.question) && !q.history.length,
  ) as DemoQuestion;
  await page.getByLabel('Search the other saved questions').fill(other.question);
  await expect(page.getByTestId('search-result').filter({ hasText: other.question })).toHaveCount(1);
});

test('the search says how many saved questions match, in plain English', async ({ page }) => {
  await page.goto('./');
  const search = page.getByLabel('Search the other saved questions');
  const hint = page.locator('#search-hint');
  const others = data.questions.length - FEATURED.length;
  await expect(hint).toHaveText(`${others} more saved questions`);
  const one = data.questions.find(
    (q) =>
      !FEATURED.includes(q.question) && searchQuestions(data.questions, q.question, FEATURED).length === 1,
  ) as DemoQuestion;
  await search.fill(one.question);
  await expect(hint).toHaveText('1 saved question matches');
  await expect(page.getByTestId('search-result')).toHaveCount(1);
  const all = searchQuestions(data.questions, 'the', FEATURED).length;
  expect(all).toBeGreaterThan(1);
  await search.fill('the');
  await expect(hint).toHaveText(`${all} saved questions match`);
});

test('every source document opens or downloads from this site', async ({ page, request }) => {
  await page.goto('./');
  const docs = new Set(data.questions.flatMap((q) => q.sources.map((s) => s.document)));
  for (const d of docs) {
    const res = await request.get(`docs/${encodeURIComponent(d)}`);
    expect(res.status(), d).toBe(200);
    const link = docLink(d, null);
    expect(link.label).toBe(/\.(docx|pptx)$/i.test(d) ? 'Download' : /\.pdf$/i.test(d) ? 'Open PDF' : 'Open');
  }
  // A Word or PowerPoint source is a download link, labelled so.
  const withOffice = data.questions.find((q) => q.sources.some((s) => /\.(docx|pptx)$/i.test(s.document)));
  if (withOffice) {
    await page.getByLabel('Search the other saved questions').fill(withOffice.question);
    const target = FEATURED.includes(withOffice.question)
      ? page.getByRole('button', { name: withOffice.question })
      : page.getByTestId('search-result').first();
    await target.click();
    const link = turn(page).getByTestId('source-link').filter({ hasText: 'Download' }).first();
    await expect(link).toHaveAttribute('download', /\.(docx|pptx)$/);
  }
});

test('works with the keyboard alone, with a visible focus ring', async ({ page }) => {
  await page.goto('./');
  // The question buttons are drawn from the saved answers; a visitor tabs to them once they are there.
  await expect(page.getByTestId('featured-question').first()).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the questions' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  const buttons = page.getByTestId('featured-question');
  await expect(buttons.first()).toBeFocused();
  const ring = await buttons.first().evaluate((n) => {
    const s = getComputedStyle(n);
    return { style: s.outlineStyle, width: Number.parseFloat(s.outlineWidth) };
  });
  expect(ring.style).toBe('solid');
  expect(ring.width).toBeGreaterThanOrEqual(2);
  await page.keyboard.press('Tab');
  await expect(buttons.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expectMatchesSaved(page, byText(FEATURED[1] as string));
  await page.getByLabel('Search the other saved questions').focus();
  await page.keyboard.type('xyzzy');
  await expect(page.getByTestId('no-match')).toBeVisible();
});

test('text and focus rings have enough contrast (WCAG AA)', async ({ page }) => {
  await page.goto('./');
  await expect(turn(page).getByTestId('demo-cta')).toBeVisible();
  const failures = await page.evaluate(() => {
    type C = { r: number; g: number; b: number; a: number };
    const parse = (c: string): C => {
      const [r = 0, g = 0, b = 0, a = 1] = (c.match(/[\d.]+/g) ?? []).map(Number);
      return { r, g, b, a };
    };
    const over = (top: C, under: C): C => ({
      r: top.r * top.a + under.r * (1 - top.a),
      g: top.g * top.a + under.g * (1 - top.a),
      b: top.b * top.a + under.b * (1 - top.a),
      a: 1,
    });
    const lum = (c: C) => {
      const f = (v: number) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const ratio = (a: C, b: C) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
      return (hi + 0.05) / (lo + 0.05);
    };
    const parent = (n: Element) => n.parentElement ?? ((n.getRootNode() as ShadowRoot).host || null);
    const root = getComputedStyle(document.documentElement);
    const heroBg = parse(getComputedStyle(document.querySelector('.hero') as Element).backgroundColor);
    const glow = over(parse(root.getPropertyValue('--hero-glow')), heroBg);
    /** The solid colours behind an element; in the top section, both the plain background and the glow. */
    const backgrounds = (n: Element): C[] => {
      const layers: C[] = [];
      let base: C[] = [{ r: 255, g: 255, b: 255, a: 1 }];
      for (let e: Element | null = n; e; e = parent(e)) {
        if (e.classList.contains('hero')) {
          base = [heroBg, glow];
          break;
        }
        const c = parse(getComputedStyle(e).backgroundColor);
        if (c.a > 0) layers.push(c);
        if (c.a >= 1) {
          base = [layers.pop() as C];
          break;
        }
      }
      return base.map((b) => layers.reduceRight((acc, l) => over(l, acc), b));
    };
    const elements: Element[] = [...document.querySelectorAll('body *')];
    const shadow = document.getElementById('chat')?.shadowRoot;
    if (shadow) elements.push(...shadow.querySelectorAll('*'));
    const bad: string[] = [];
    for (const e of elements) {
      const text = [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent?.trim());
      const r = e.getBoundingClientRect();
      if (!text || r.width < 2 || r.height < 2 || !e.checkVisibility({ visibilityProperty: true })) continue;
      const s = getComputedStyle(e);
      const size = Number.parseFloat(s.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
      for (const bg of backgrounds(e)) {
        const value = ratio(over(parse(s.color), bg), bg);
        if (value < (large ? 3 : 4.5))
          bad.push(`${e.tagName}.${e.className} "${e.textContent?.trim().slice(0, 30)}" ${value.toFixed(2)}`);
      }
    }
    // Focus rings (non-text contrast, 3:1) on a question button and a link in the top section.
    for (const sel of ['.question', '.hero .button']) {
      const e = document.querySelector(sel) as HTMLElement;
      e.focus();
      if (getComputedStyle(e).outlineStyle !== 'solid') bad.push(`no focus ring on ${sel}`);
      const ringColour = parse(getComputedStyle(e).outlineColor);
      const around = backgrounds(parent(e) as Element);
      for (const bg of around) {
        const value = ratio(ringColour, bg);
        if (value < 3) bad.push(`focus ring on ${sel} ${value.toFixed(2)}`);
      }
    }
    return bad;
  });
  expect(failures).toEqual([]);
});

test('the page has no horizontal scroll and readable buttons', async ({ page }) => {
  await page.goto('./');
  // The three top buttons stay on one line; on a phone the video button reads "Video".
  const top = page.getByRole('navigation', { name: 'More about AskDocs' }).getByRole('link');
  await expect(top).toHaveCount(3);
  const video = page.getByRole('link', { name: 'Watch the video' });
  const narrow = (page.viewportSize()?.width ?? 0) < 640;
  await expect(video).toHaveText(narrow ? 'Video' : 'Watch the video', { useInnerText: true });
  const boxes = await Promise.all([0, 1, 2].map((i) => box(top.nth(i))));
  for (const b of boxes) {
    expect(Math.abs(b.y - (boxes[0]?.y ?? 0))).toBeLessThan(2);
    expect(b.height).toBeLessThan(50);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const question = await box(page.getByTestId('featured-question').first());
  expect(question.height).toBeGreaterThanOrEqual(44);
});
