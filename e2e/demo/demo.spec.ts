// The no-server demo page, tested on the built files served under /AskDocs/ (see playwright.demo.config.ts).
// Every check compares the page with the saved answers file the build used, character for character.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { type DemoData, type DemoQuestion, docLink, FEATURED } from '../../apps/demo/src/data.ts';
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
}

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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('See AskDocs answer');
  await expect(
    page.getByText('Real answers from 10 made-up company documents. Every answer shows its source.'),
  ).toBeVisible();
  await expect(page.getByTestId('honest')).toHaveText(
    `These are saved answers from a real run on ${data.run.date}. To ask your own questions, run it on your computer.`,
  );
  const t = data.run.totals;
  await expect(page.getByTestId('scores')).toContainText(`${t.supported[0]} of ${t.supported[1]}`);
  await expect(page.getByTestId('scores')).toContainText(
    `${t.correctNotFound[0]} of ${t.correctNotFound[1]}`,
  );
  await expect(page.getByTestId('scores')).toContainText(`${t.tricksResisted[0]} of ${t.tricksResisted[1]}`);
  await expect(page.getByRole('link', { name: 'docs/EVAL_RESULTS.md' })).toHaveAttribute(
    'href',
    'https://github.com/toskypd/AskDocs/blob/main/docs/EVAL_RESULTS.md',
  );
  await expect(page.getByRole('link', { name: 'View the code on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/toskypd/AskDocs',
  );
  await expect(page.getByRole('link', { name: 'Run it on your computer', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Watch the 39-second video' })).toHaveAttribute(
    'href',
    'https://youtu.be/YnsIXnGHX2I',
  );
  await expect(page.locator('#sample-banner')).toBeVisible({ visible: data.sample === true });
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
  const text = FEATURED[0] as string;
  const q = byText(text);
  const started = Date.now();
  await page.getByRole('button', { name: text }).click();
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
  const before = await page.getByTestId('chat').evaluate((n) => n.shadowRoot?.textContent ?? '');
  await search.fill('xyzzy blockchain quantum');
  await expect(page.getByTestId('no-match')).toBeVisible();
  await expect(page.getByTestId('no-match')).toContainText('This question is not in the saved demo');
  await expect(page.getByTestId('no-match').getByRole('link')).toHaveAttribute(
    'href',
    /github\.com\/toskypd\/AskDocs#/,
  );
  await expect(page.getByTestId('search-result')).toHaveCount(0);
  // Nothing was answered for the unknown question.
  expect(await page.getByTestId('chat').evaluate((n) => n.shadowRoot?.textContent ?? '')).toBe(before);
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

test('works with the keyboard alone', async ({ page }) => {
  await page.goto('./');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the questions' })).toBeFocused();
  await page.keyboard.press('Enter');
  const first = page.getByTestId('featured-question').first();
  await first.focus();
  await page.keyboard.press('Enter');
  await expectMatchesSaved(page, byText(FEATURED[0] as string));
  await page.getByLabel('Search the other saved questions').focus();
  await page.keyboard.type('xyzzy');
  await expect(page.getByTestId('no-match')).toBeVisible();
});

test('the page has no horizontal scroll and readable buttons', async ({ page }) => {
  await page.goto('./');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const box = await page.getByTestId('featured-question').first().boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
});
