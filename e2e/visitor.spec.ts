import { expect, type Locator, type Page, test } from '@playwright/test';

/** The citation sits on its word: no whitespace before it, no margin or padding around it. */
async function expectTightCitation(answer: Locator, selector: string) {
  const cite = answer.locator(selector).first();
  await expect(cite).toHaveText('1');
  const layout = await cite.evaluate((n) => {
    const s = getComputedStyle(n);
    return {
      before: n.previousSibling?.textContent ?? '',
      after: n.nextSibling?.textContent ?? '',
      spacing: [s.marginLeft, s.marginRight, s.paddingLeft, s.paddingRight],
    };
  });
  expect(layout.before).not.toMatch(/\s$/);
  expect(layout.after).not.toMatch(/^\s+[.,;:!?]/);
  expect(layout.spacing).toEqual(['0px', '0px', '0px', '0px']);
}

const SITE = `http://localhost:${process.env.E2E_SITE_PORT ?? '5180'}`;
const APP_URL = process.env.APP_URL ?? 'http://localhost:3000';

let pk = '';

test.beforeAll(async ({ request }) => {
  // The owner sets up a project through the API, like the admin panel does.
  expect(
    (
      await request.post(`${APP_URL}/v1/test-login`, {
        data: { email: `site-owner-${Date.now()}@example.com` },
      })
    ).ok(),
  ).toBe(true);
  const { project } = await (
    await request.post(`${APP_URL}/v1/projects`, { data: { name: 'Website' } })
  ).json();
  const docs: [string, string][] = [
    [
      'refunds.txt',
      'Refunds on the Pro plan are available within 30 days of purchase. The Pro plan costs 29 dollars per month.',
    ],
    [
      'markup.txt',
      'Markup test snippet: <img src=x onerror="window.__xss=1"> <script>window.__xss=2</script> <b>bold?</b> end of markup test snippet.',
    ],
  ];
  for (const [name, text] of docs) {
    const res = await request.post(`${APP_URL}/v1/projects/${project.id}/documents`, {
      multipart: { file: { name, mimeType: 'text/plain', buffer: Buffer.from(text) } },
    });
    expect(res.status()).toBe(202);
  }
  await expect
    .poll(
      async () =>
        (await (await request.get(`${APP_URL}/v1/projects/${project.id}/documents`)).json()).documents
          .map((d: any) => d.status)
          .join(','),
      {
        timeout: 60_000,
      },
    )
    .toBe('ready,ready');
  await request.patch(`${APP_URL}/v1/projects/${project.id}`, {
    data: { allowedOrigins: [SITE], suggestedQuestions: ['How do refunds work?'] },
  });
  pk = (
    await (
      await request.post(`${APP_URL}/v1/projects/${project.id}/keys`, { data: { kind: 'publishable' } })
    ).json()
  ).key.secret;
});

async function ask(page: Page, question: string) {
  await page.getByLabel('Your question').fill(question);
  await page.getByLabel('Your question').press('Enter');
  const answer = page.getByTestId('widget-answer').last();
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 30_000 });
  return answer;
}

test('visitor: streamed answer with source, follow-up, page change, honest "not found"', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${SITE}/?host=${encodeURIComponent(APP_URL)}&key=${pk}`);
  await page.getByRole('button', { name: /Open chat/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('button', { name: 'How do refunds work?' })).toBeVisible();
  // The browser tests run offline (fake AI), and the widget says so.
  await expect(page.getByTestId('widget-offline')).toContainText('not written by an AI');

  const first = await ask(page, 'How long are refunds available on the Pro plan?');
  await expect(first).toContainText('30 days');
  await expect(first.getByTestId('widget-sources')).toContainText('refunds.txt');
  await expectTightCitation(first, '.cite');
  // The visitor's question sits on the right of the panel, the answer on the left.
  const log = await page.getByRole('log').boundingBox();
  const mine = await page.locator('.msg.user').first().boundingBox();
  const reply = await first.boundingBox();
  if (!log || !mine || !reply) throw new Error('chat not laid out');
  expect(log.x + log.width - (mine.x + mine.width)).toBeLessThan(24);
  expect(mine.x - log.x).toBeGreaterThan(24);
  expect(reply.x - log.x).toBeLessThan(24);

  const followUp = await ask(page, 'How much does it cost?');
  await expect(followUp).toContainText('29 dollars');

  // The conversation survives a page change.
  await page.getByRole('link', { name: 'Pricing page' }).click();
  await expect(page.getByRole('heading', { name: 'Pricing' })).toBeVisible();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByTestId('widget-answer').first()).toContainText('30 days');

  const offTopic = await ask(page, 'What is the capital of France?');
  await expect(offTopic).toContainText("couldn't find");
  await expect(offTopic.getByTestId('widget-sources')).toHaveCount(0);

  // The site's aggressive CSS did not leak into the widget.
  const fontFamily = await page.getByLabel('Your question').evaluate((n) => getComputedStyle(n).fontFamily);
  expect(fontFamily).not.toContain('Georgia');
  expect(errors).toEqual([]);
});

test('test 11: HTML or script in an answer is shown as text', async ({ page }) => {
  await page.goto(`${SITE}/?host=${encodeURIComponent(APP_URL)}&key=${pk}`);
  await page.getByRole('button', { name: /Open chat/ }).click();
  const answer = await ask(page, 'What does the markup test snippet look like?');
  await expect(answer).toContainText('<script>window.__xss=2</script>');
  await expect(answer).toContainText('<img src=x onerror="window.__xss=1">');
  expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
  const injected = await page.evaluate(() => {
    const root = document.querySelector('[data-askdocs]')?.shadowRoot;
    return root
      ? root.querySelectorAll(
          '[data-testid="widget-answer"] img, [data-testid="widget-answer"] script, [data-testid="widget-answer"] b',
        ).length
      : -1;
  });
  expect(injected).toBe(0);
});

test('visitor: the widget notes an answer that cites no source', async ({ page }) => {
  const body = [
    ['start', { conversationId: 'c-test', messageId: 'm-test' }],
    ['delta', { text: 'Refunds take 30 days.' }],
    ['sources', { sources: [] }],
    ['done', { answerable: true, uncited: true }],
  ]
    .map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('');
  await page.route('**/v1/chat', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 200,
          contentType: 'text/event-stream',
          headers: { 'access-control-allow-origin': SITE },
          body,
        })
      : route.continue(),
  );
  await page.goto(`${SITE}/?host=${encodeURIComponent(APP_URL)}&key=${pk}`);
  await page.getByRole('button', { name: /Open chat/ }).click();
  const answer = await ask(page, 'How long are refunds available?');
  await expect(answer).toContainText('Refunds take 30 days.');
  await expect(answer.getByTestId('widget-uncited')).toHaveText('No source was cited for this answer.');
  await expect(answer.getByTestId('widget-sources')).toHaveCount(0);
});

test('visitor: full screen on phones, Escape closes @phone', async ({ page }) => {
  await page.goto(`${SITE}/?host=${encodeURIComponent(APP_URL)}&key=${pk}`);
  await page.getByRole('button', { name: /Open chat/ }).click();
  const box = await page.getByRole('dialog').boundingBox();
  const viewport = page.viewportSize();
  expect(box?.width).toBe(viewport?.width);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('a broken key never breaks the website', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${SITE}/?host=${encodeURIComponent(APP_URL)}&key=pk_live_${'x'.repeat(32)}`);
  await expect(page.getByRole('heading', { name: 'Fernhollow Cloud' })).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByRole('button', { name: /Open chat/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});
