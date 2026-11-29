import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against the production build (with its
 * Content-Security-Policy), because that is what users get: workers, lazy
 * chunks and the CSP must all work together. The build is served under a
 * sub-path by a static server that behaves like GitHub Pages, so base-path
 * and deep-link bugs show up here, not in production.
 */
const BASE = '/files/';
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:4173${BASE}`,
    trace: 'off',
    acceptDownloads: true,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `BASE_PATH=${BASE} SITE_URL=http://localhost:4173${BASE} npm run build && node e2e/static-server.mjs 4173 ${BASE}`,
    url: `http://localhost:4173${BASE}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
