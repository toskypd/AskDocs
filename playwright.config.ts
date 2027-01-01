import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

if (existsSync('.env')) process.loadEnvFile('.env');

// Needs the docker-compose services (postgres, valkey, qdrant, docs-ai) running and migrated.
// Starts the API, worker and admin panel itself, using .env plus the test-only login and the offline fake AI
// (answers are checked word for word, and a test run must not call paid models even when .env is set to live).
const APP_URL = process.env.APP_URL ?? 'http://localhost:3000';
const API_PORT = new URL(process.env.API_URL ?? 'http://localhost:4000').port || '4000';
const WEB_PORT = new URL(APP_URL).port || '3000';
const SITE_PORT = process.env.E2E_SITE_PORT ?? '5180';
const env = { E2E_TEST_LOGIN: 'true', NODE_ENV: 'test', LOG_LEVEL: 'warn', AI_PROVIDER: 'fake' };

export default defineConfig({
  testDir: 'e2e',
  // The demo page has its own config (playwright.demo.config.ts).
  testIgnore: 'demo/**',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: APP_URL, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, grepInvert: /@phone/ },
    { name: 'phone', use: { ...devices['Pixel 7'] }, grep: /@phone/ },
  ],
  webServer: [
    {
      command: 'node --env-file-if-exists=.env apps/api/src/server.ts',
      url: `http://localhost:${API_PORT}/healthz`,
      // The API listens on PORT; take it from API_URL so a changed API port works here too.
      env: { ...env, PORT: API_PORT },
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'node --env-file-if-exists=.env apps/worker/src/main.ts',
      url: 'http://localhost:4091/healthz',
      env: { ...env, WORKER_HEALTH_PORT: '4091' },
      reuseExistingServer: !process.env.CI,
    },
    {
      command: process.env.CI ? 'pnpm --filter @askdocs/web start' : 'pnpm --filter @askdocs/web dev',
      url: `${APP_URL}/login`,
      env: { ...env, WEB_PORT, API_URL: `http://localhost:${API_PORT}` },
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
    {
      command: `node e2e/serve-site.ts ${SITE_PORT}`,
      url: `http://localhost:${SITE_PORT}/`,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
