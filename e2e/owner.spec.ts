import { resolve } from 'node:path';
import { expect, type Locator, test } from '@playwright/test';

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

const PDF = resolve(import.meta.dirname, '../packages/testkit/fixtures/sample.pdf');

test('owner: sign in, create project, upload PDF, ask, see source, copy embed code', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const email = `owner-${Date.now()}@example.com`;
  const login = await page.request.post('/v1/test-login', { data: { email } });
  expect(login.ok()).toBe(true);

  await page.goto('/projects');
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  await expect(page.getByText('No projects yet')).toBeVisible();
  await page.getByLabel('Project name').fill('Help centre');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { name: 'Help centre' })).toBeVisible();

  await page.getByTestId('file-input').setInputFiles(PDF);
  const row = page.getByTestId('doc-sample.pdf');
  await expect(row).toBeVisible();
  await expect(row.getByTestId('status')).toHaveText('ready', { timeout: 150_000 });

  await page.getByRole('link', { name: 'Test chat' }).click();
  await page.getByLabel('Your question').fill('How long are refunds available on the Pro plan?');
  await page.getByRole('button', { name: 'Send' }).click();
  const answer = page.getByTestId('answer').last();
  await expect(answer).toContainText('30 days');
  await expect(answer.getByTestId('sources')).toContainText('sample.pdf');
  await expectTightCitation(answer, 'sup');

  await page.getByRole('link', { name: 'Embed' }).click();
  await page.getByRole('button', { name: 'New publishable key (widget)' }).click();
  await expect(page.getByTestId('new-key')).toContainText('pk_live_');
  await expect(page.getByTestId('embed-code')).toHaveValue(
    /<script src=".*\/widget\.js" data-key="pk_live_[0-9A-Za-z]{32}" async><\/script>/,
  );
  await page.getByRole('button', { name: 'Copy embed code' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('data-key="pk_live_');

  await page.getByRole('link', { name: 'Conversations' }).click();
  await expect(page.getByText('Q: How long are refunds available on the Pro plan?')).toBeVisible();
});

test('owner: a streaming answer scrolls only the chat box, not the page', async ({ page }) => {
  // A short window, so the bottom of the chat box is below the fold while the owner reads the top of the page.
  await page.setViewportSize({ width: 1024, height: 400 });
  const login = await page.request.post('/v1/test-login', {
    data: { email: `scroll-${Date.now()}@example.com` },
  });
  expect(login.ok()).toBe(true);
  await page.goto('/projects');
  await page.getByLabel('Project name').fill('Scroll check');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('link', { name: 'Test chat' }).click();

  for (const question of ['First question?', 'Second question?', 'Third question?']) {
    await page.getByLabel('Your question').fill(question);
    // Send, then put the page back at the top, before React adds the new turn.
    await page.evaluate(() => {
      document.getElementById('chat-input')?.closest('form')?.requestSubmit();
      window.scrollTo(0, 0);
    });
    await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  }
  const log = page.locator('[aria-live="polite"]').first();
  const fill = await log.evaluate((n) => ({
    overflow: n.scrollHeight > n.clientHeight,
    gap: n.scrollHeight - n.clientHeight - n.scrollTop,
  }));
  expect(fill.overflow).toBe(true);
  expect(fill.gap).toBeLessThanOrEqual(1);
});

/** A chat reply as the API streams it, so the screen can be tested with any answer. */
function sse(text: string, sources: object[], done: object) {
  return [
    ['start', { conversationId: 'c-test', messageId: 'm-test' }],
    ['delta', { text }],
    ['sources', { sources }],
    ['done', done],
  ]
    .map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('');
}

test('owner: test chat notes an answer that cites no source', async ({ page }) => {
  const login = await page.request.post('/v1/test-login', {
    data: { email: `uncited-${Date.now()}@example.com` },
  });
  expect(login.ok()).toBe(true);
  await page.goto('/projects');
  await page.getByLabel('Project name').fill('Uncited check');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('link', { name: 'Test chat' }).click();
  const replies = [
    sse('Refunds take 30 days.', [], { answerable: true, uncited: true }),
    sse(
      'Refunds take 30 days [1].',
      [{ number: 1, document: 'refunds.md', page: null, snippet: 'Refunds: 30 days.' }],
      {
        answerable: true,
      },
    ),
  ];
  await page.route('**/v1/projects/*/chat', (route) =>
    route.fulfill({ status: 200, contentType: 'text/event-stream', body: replies.shift() ?? '' }),
  );
  for (const question of ['How long do refunds take?', 'And with a source?']) {
    await page.getByLabel('Your question').fill(question);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
  }
  const [uncited, cited] = [page.getByTestId('answer').nth(0), page.getByTestId('answer').nth(1)];
  await expect(uncited).toContainText('Refunds take 30 days.');
  await expect(uncited.getByTestId('uncited')).toHaveText('No source was cited for this answer.');
  await expect(cited.getByTestId('sources')).toContainText('refunds.md');
  await expect(cited.getByTestId('uncited')).toHaveCount(0);
});

test('owner: offline mode says on screen that answers are quoted, not AI-written', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByTestId('offline-notice')).toContainText('not written by an AI');
  const login = await page.request.post('/v1/test-login', {
    data: { email: `offline-${Date.now()}@example.com` },
  });
  expect(login.ok()).toBe(true);
  await page.goto('/projects');
  await expect(page.getByTestId('offline-notice')).toBeVisible();
  await expect(page.getByTestId('offline-notice').getByRole('link')).toHaveAttribute(
    'href',
    /#using-real-models$/,
  );
});

test('owner: an offline server offers the demo login, and the button signs in', async ({ page }) => {
  // The demo account, as db:seed and docker-compose.try.yml create it (already there on a second run).
  await page.request.post('/api/auth/sign-up/email', {
    data: { email: 'demo@example.com', password: 'demo-password', name: 'Demo Owner' },
  });
  await page.goto('/login');
  await expect(page.getByTestId('demo-login')).toContainText('demo@example.com');
  await page.getByRole('button', { name: 'Use demo login' }).click();
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
});

test('owner: no demo login on the sign-in page unless the server offers it', async ({ page }) => {
  // As a server with real models (or in production) answers: no demoLogin field.
  await page.route('**/v1/auth-methods', (route) =>
    route.fulfill({
      json: { google: false, email: true, testLogin: false, productName: 'AskDocs', offline: false },
    }),
  );
  await page.goto('/login');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByTestId('demo-login')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Use demo login' })).toHaveCount(0);
});

test('owner: every screen works on a phone @phone', async ({ page }) => {
  await page.request.post('/v1/test-login', { data: { email: `phone-${Date.now()}@example.com` } });
  await page.goto('/projects');
  await page.getByLabel('Project name').fill('Phone project');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { name: 'Phone project' })).toBeVisible();
  for (const tab of ['Test chat', 'Embed', 'Conversations', 'Settings', 'Documents']) {
    await page.getByRole('link', { name: tab }).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${tab} scrolls sideways`).toBeLessThanOrEqual(1);
  }
});

test('owner: keyboard users can reach the main actions with visible focus', async ({ page }) => {
  await page.request.post('/v1/test-login', { data: { email: `kbd-${Date.now()}@example.com` } });
  await page.goto('/projects');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const focused = page.locator(':focus');
  await expect(focused).toHaveAttribute('id', 'project-name');
  await page.keyboard.type('Keyboard project');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Keyboard project' })).toBeVisible();
});
