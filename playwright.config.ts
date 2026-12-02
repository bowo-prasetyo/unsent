import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against the production build (with its
 * Content-Security-Policy), because that is what users get: workers, lazy
 * chunks and the CSP must all work together. The build is served under a
 * sub-path by a static server that behaves like GitHub Pages, so base-path
 * and deep-link bugs show up here, not in production.
 *
 * Two builds are tested: the default one, which ships no HEVC decoder, and
 * one made with HEIC_DECODER=libheif (*.libheif.spec.ts).
 */
const BASE = '/unsent/';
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
  projects: [
    // The default build: what the site ships.
    { name: 'chromium', testIgnore: /\.libheif\.spec\.ts$/, use: { ...devices['Desktop Chrome'] } },
    // A HEIC_DECODER=libheif build (README, "HEIC and patents"), for the tests of its HEIC decoder.
    {
      name: 'chromium-libheif',
      testMatch: /\.libheif\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:4174${BASE}` },
    },
  ],
  webServer: [
    {
      command: `VITE_FAMILY_ORIGIN=http://localhost:4173 BASE_PATH=${BASE} SITE_URL=http://localhost:4173${BASE} npm run build && node e2e/static-server.mjs 4173 ${BASE}`,
      url: `http://localhost:4173${BASE}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: `VITE_FAMILY_ORIGIN=http://localhost:4174 HEIC_DECODER=libheif OUT_DIR=dist-libheif BASE_PATH=${BASE} SITE_URL=http://localhost:4174${BASE} npx vite build && node e2e/static-server.mjs 4174 ${BASE} dist-libheif`,
      url: `http://localhost:4174${BASE}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
