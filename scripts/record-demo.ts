// Records the README demo: an owner uploads documents and tests the chat, then a visitor uses the widget.
// Needs the app running with real models and the test sign-in, on ports that do not clash with `pnpm dev`:
//   AI_PROVIDER=live E2E_TEST_LOGIN=true APP_URL=http://localhost:3300 API_URL=http://localhost:4300 \
//     PORT=4300 WORKER_HEALTH_PORT=4092 node scripts/dev.ts
//   node e2e/serve-site.ts 5181
//   node scripts/record-demo.ts http://localhost:3300 http://localhost:5181 && scripts/make-demo-gif.sh
// Writes the raw video and a list of "waiting" spans to .data/demo/; scripts/make-demo-gif.sh turns them
// into docs/demo.gif. Uses the made-up Fernhollow documents from evals/corpus.
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect, type Page } from '@playwright/test';

const APP = process.argv[2] ?? 'http://localhost:3300';
const SITE = process.argv[3] ?? 'http://localhost:5181';
const OUT = resolve(import.meta.dirname, '../.data/demo');
const CORPUS = resolve(import.meta.dirname, '../evals/corpus');
const FILES = ['pricing.pdf', 'support-sla.pptx', 'refund-policy.docx', 'release-notes.pptx'];
const SIZE = { width: 1280, height: 800 };

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: SIZE,
  deviceScaleFactor: 1,
  recordVideo: { dir: OUT, size: SIZE },
});
// Hide the Next.js development badge, which a production build does not show.
await context.addInitScript(() => {
  document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = 'nextjs-portal { display: none !important; }';
    document.head.append(style);
  });
});
const page = await context.newPage();
const started = performance.now();
const at = () => (performance.now() - started) / 1000;
// Spans where the viewer would only watch a spinner; the GIF plays them faster.
const waits: [number, number][] = [];
async function waiting<T>(fn: () => Promise<T>): Promise<T> {
  const from = at();
  const result = await fn();
  waits.push([from, at()]);
  return result;
}
const pause = (ms: number) => page.waitForTimeout(ms);
async function type(p: Page, label: string, text: string) {
  await p.getByLabel(label).pressSequentially(text, { delay: 35 });
}

// Sign in (the test-only route, so the demo starts on the projects page).
const login = await page.request.post(`${APP}/v1/test-login`, {
  data: { email: `demo-${Date.now()}@example.com` },
});
if (!login.ok()) throw new Error(`test login failed: ${login.status()}; is E2E_TEST_LOGIN=true set?`);

// 1. Create a project and upload documents.
await page.goto(`${APP}/projects`);
await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
await pause(800);
await type(page, 'Project name', 'Fernhollow Help');
await pause(300);
await page.getByRole('button', { name: 'Create project' }).click();
await expect(page.getByRole('heading', { name: 'Fernhollow Help' })).toBeVisible();
await pause(800);
await page.getByTestId('file-input').setInputFiles(FILES.map((f) => resolve(CORPUS, f)));
await waiting(async () => {
  for (const f of FILES) {
    await expect(page.getByTestId(`doc-${f}`).getByTestId('status')).toHaveText('ready', {
      timeout: 180_000,
    });
  }
});
await pause(1500);

// 2. Test chat: an answer with sources, a follow-up, and an honest "not found".
await page.getByRole('link', { name: 'Test chat' }).click();
await expect(page.getByLabel('Your question')).toBeVisible();
await pause(600);
for (const [question, expected] of [
  ['How fast does support answer on the Team plan?', '1 business day'],
  ['And on the Enterprise plan?', '1 hour'],
  ['Do you integrate with Shopify?', "couldn't find"],
] as const) {
  await type(page, 'Your question', question);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('answer').last()).toContainText(expected, { timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 30_000 });
  await pause(2200);
}

// 3. The widget on a website. Key and allowed website are set through the API, as the Embed tab does.
const projectId = new URL(page.url()).pathname.split('/')[2];
await page.request.patch(`${APP}/v1/projects/${projectId}`, {
  data: { allowedOrigins: [SITE], suggestedQuestions: ['How long is the free trial?'] },
});
const { key } = await (
  await page.request.post(`${APP}/v1/projects/${projectId}/keys`, { data: { kind: 'publishable' } })
).json();
await page.goto(`${SITE}/?host=${encodeURIComponent(APP)}&key=${key.secret}`);
await pause(1500);
await page.getByRole('button', { name: /Open chat/ }).click();
await expect(page.getByRole('dialog')).toBeVisible();
await pause(1000);
await type(page, 'Your question', 'Can I get my money back on an annual plan after two months?');
await page.getByLabel('Your question').press('Enter');
await expect(page.getByTestId('widget-answer').last()).toContainText(/pro-rata|10%/, { timeout: 30_000 });
await expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 30_000 });
await pause(3500);

const video = page.video();
await context.close();
await browser.close();
await rename((await video?.path()) as string, resolve(OUT, 'demo.webm'));
await writeFile(resolve(OUT, 'waits.json'), JSON.stringify(waits));
console.log(`video: ${resolve(OUT, 'demo.webm')} (${at().toFixed(1)} s); waits: ${JSON.stringify(waits)}`);
