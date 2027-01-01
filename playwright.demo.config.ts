import { defineConfig, devices } from '@playwright/test';

// The no-server demo page: built static files served under /AskDocs/, like GitHub Pages.
// DEMO_DATA=sample tests the page with made-up sample data; without it, with the real saved answers.
const PORT = process.env.DEMO_PORT ?? '5190';
const sample = process.env.DEMO_DATA === 'sample';

export default defineConfig({
  testDir: 'e2e/demo',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-demo' }]]
    : 'list',
  use: { baseURL: `http://localhost:${PORT}/AskDocs/`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `pnpm --filter @askdocs/demo build:demo && node e2e/serve-demo.ts ${PORT}`,
    url: `http://localhost:${PORT}/AskDocs/`,
    env: sample ? { DEMO_DATA: 'sample' } : {},
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
