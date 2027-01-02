// Makes the demo page's share image (apps/demo/public/og.png, 1200 x 630) from the built page.
// Run after building with the real saved answers: pnpm demo:build && node scripts/demo-og.ts
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const root = resolve(import.meta.dirname, '..');
const built = JSON.parse(readFileSync(resolve(root, 'apps/demo/dist/answers.json'), 'utf8'));
if (built.sample) throw new Error('The built page uses sample data; build it with the real answers first.');

const port = 5199;
const server = spawn(process.execPath, [resolve(root, 'e2e/serve-demo.ts'), String(port)], {
  stdio: 'ignore',
});
try {
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`http://localhost:${port}/AskDocs/`);
  await page.getByRole('button', { name: 'How much does the Team plan cost per month?' }).click();
  await page.getByTestId('demo-notes').waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: resolve(root, 'apps/demo/public/og.png') });
  await browser.close();
  console.log('apps/demo/public/og.png');
} finally {
  server.kill();
}
