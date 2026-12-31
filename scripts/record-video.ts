// Records the 1080p social video: upload documents, ask a question, show the answer with its source,
// then an honest "not found". Same setup as scripts/record-demo.ts (real models, test sign-in).
//   node scripts/record-video.ts http://localhost:3500 && scripts/make-video.sh
// Writes the raw video and the "waiting" spans to .data/video/. The page is zoomed so text stays readable
// on a phone. Captions are drawn into the page; the processing wait is labelled with its speed-up.
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect, type Page } from '@playwright/test';

const APP = process.argv[2] ?? 'http://localhost:3500';
const SPEED = Number(process.env.VIDEO_SPEED ?? 8);
const ZOOM = 1.75;
const OUT = resolve(import.meta.dirname, '../.data/video');
const CORPUS = resolve(import.meta.dirname, '../evals/corpus');
const FILES = ['pricing.pdf', 'support-sla.pptx', 'refund-policy.docx', 'getting-started.md'];
const SIZE = { width: 1920, height: 1080 };

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: SIZE,
  deviceScaleFactor: 1,
  recordVideo: { dir: OUT, size: SIZE },
});
await context.addInitScript((zoom) => {
  document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = `nextjs-portal { display: none !important; } html { zoom: ${zoom}; }
      /* CSS zoom does not scale vh, so size the chat box as it would be on a real ${Math.round(1920 / zoom)}x${Math.round(1080 / zoom)} screen. */
      .h-\\[min\\(70vh\\,720px\\)\\] { height: calc(70vh / ${zoom}) !important; }
      #video-caption { position: fixed; left: 50%; top: 14px; transform: translateX(-50%); z-index: 99999;
        background: rgba(15, 23, 42, 0.9); color: #fff; font: 600 17px/1.35 system-ui, sans-serif;
        padding: 8px 16px; border-radius: 10px; max-width: 92vw; text-align: center; pointer-events: none; }
      #video-caption:empty { display: none; }
      #video-caption em { font-style: normal; color: #fbbf24; }`;
    document.head.append(style);
    const caption = document.createElement('div');
    caption.id = 'video-caption';
    caption.innerHTML = sessionStorage.getItem('video-caption') ?? '';
    document.body.append(caption);
  });
}, ZOOM);
const page = await context.newPage();
const started = performance.now();
const at = () => (performance.now() - started) / 1000;
const waits: [number, number][] = [];
const pause = (ms: number) => page.waitForTimeout(ms);
// Captions survive page navigations through sessionStorage.
async function caption(html: string) {
  await page.evaluate((h) => {
    sessionStorage.setItem('video-caption', h);
    const el = document.getElementById('video-caption');
    if (el) el.innerHTML = h;
  }, html);
}
async function type(p: Page, label: string, text: string) {
  await p.getByLabel(label).pressSequentially(text, { delay: 40 });
}

const login = await page.request.post(`${APP}/v1/test-login`, {
  data: { email: `video-${Date.now()}@example.com` },
});
if (!login.ok()) throw new Error(`test login failed: ${login.status()}; is E2E_TEST_LOGIN=true set?`);

// 1. Create a project and upload four documents of a made-up company.
await page.goto(`${APP}/projects`);
await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
await caption('AskDocs: a chat assistant that answers only from your documents');
await pause(2500);
await type(page, 'Project name', 'Fernhollow Help');
await page.getByRole('button', { name: 'Create project' }).click();
await expect(page.getByRole('heading', { name: 'Fernhollow Help' })).toBeVisible();
await caption('Upload a made-up company’s documents: PDF, PowerPoint, Word, Markdown');
await pause(1500);
await page.getByTestId('file-input').setInputFiles(FILES.map((f) => resolve(CORPUS, f)));
await caption(`Reading and indexing the documents <em>(this part sped up ${SPEED}×)</em>`);
const from = at();
for (const f of FILES) {
  await expect(page.getByTestId(`doc-${f}`).getByTestId('status')).toHaveText('ready', { timeout: 180_000 });
}
waits.push([from, at()]);
await caption('All four documents are ready');
await pause(1800);

// 2. Test chat: an answer with its source, then a question the documents cannot answer.
await page.getByRole('link', { name: 'Test chat' }).click();
await expect(page.getByLabel('Your question')).toBeVisible();
// Show the whole chat box: scroll the window so the box's bottom edge sits at the bottom of the screen.
await page.evaluate(() => {
  const box = document.getElementById('chat-input')?.closest('form')?.parentElement;
  if (box) window.scrollBy(0, box.getBoundingClientRect().bottom + 8 - window.innerHeight);
});
await caption('Ask a question. Real models (DeepSeek V4.1 Flash), real time');
await pause(800);
await type(page, 'Your question', 'How fast does support answer on the Team plan?');
await page.getByRole('button', { name: 'Send' }).click();
await expect(page.getByTestId('answer').last()).toContainText('1 business day', { timeout: 30_000 });
await expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 30_000 });
await caption('Every answer cites its source, with the passage it came from');
await pause(5000);

await caption('Now something the documents do not cover');
await type(page, 'Your question', 'Do you integrate with Shopify?');
await page.getByRole('button', { name: 'Send' }).click();
await expect(page.getByTestId('answer').last()).toContainText("couldn't find", { timeout: 30_000 });
await expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 30_000 });
await caption('It says “I couldn’t find that” instead of guessing');
await pause(4500);
await caption('Open source (MIT) · github.com/toskypd/AskDocs');
await pause(3500);

const video = page.video();
await context.close();
await browser.close();
await rename((await video?.path()) as string, resolve(OUT, 'raw.webm'));
await writeFile(resolve(OUT, 'waits.json'), JSON.stringify({ speed: SPEED, waits }));
console.log(`raw: ${resolve(OUT, 'raw.webm')} (${at().toFixed(1)} s); waits: ${JSON.stringify(waits)}`);
