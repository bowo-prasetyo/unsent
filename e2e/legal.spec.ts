import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { listedPackages } from '../scripts/make-third-party-notices.mjs';

const root = new URL('../', import.meta.url);
const LIBHEIF_JS = JSON.parse(readFileSync(new URL('node_modules/libheif-js/package.json', root), 'utf8')).version as string;

test.describe('licences', () => {
  test('the Licences page lists the bundled software; the default build has no HEIC decoder of its own', async ({ page }) => {
    await page.goto('./');
    await page.getByRole('contentinfo').getByRole('link', { name: 'Licences' }).click();
    await expect(page).toHaveURL(/\/unsent\/licences$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Licences');
    const table = page.getByRole('table');
    await expect(table.getByRole('row', { name: /^PDF\.js 6\.5\.438 Apache-2\.0/ })).toBeVisible();
    // The default build ships no HEVC decoder: HEIC photos are decoded by the browser.
    await expect(table.getByRole('row', { name: /libheif|libde265/ })).toHaveCount(0);
    await expect(page.getByText('This copy of Unsent includes no HEIC decoder of its own.')).toBeVisible();
    expect((await page.request.get(`assets/vendor/libheif-js-${LIBHEIF_JS}/libheif-bundle.js`)).status()).toBe(404);
    await expect(page.getByText('based in part on the work of the Independent JPEG Group')).toBeVisible();

    // The full texts are served with the site.
    const notices = await page.request.get('third-party-notices.txt');
    expect(notices.ok()).toBe(true);
    const text = await notices.text();
    expect(text).toContain('GNU LESSER GENERAL PUBLIC LICENSE');
    expect(text).toBe(readFileSync(new URL('THIRD_PARTY_NOTICES.md', root), 'utf8'));
  });

  test('the US spelling works too', async ({ page }) => {
    await page.goto('licenses');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Licences');
  });

  test('every npm package in the build is listed in the notices', () => {
    const bundled = new Set<string>();
    for (const f of readdirSync(new URL('dist/assets/', root)).filter((f) => f.endsWith('.map'))) {
      const map = JSON.parse(readFileSync(new URL(`dist/assets/${f}`, root), 'utf8')) as { sources: string[] };
      for (const s of map.sources) {
        const at = s.lastIndexOf('node_modules/');
        if (at < 0) continue;
        const [a, b] = s.slice(at + 'node_modules/'.length).split('/');
        bundled.add(a!.startsWith('@') ? `${a}/${b}` : a!);
      }
    }
    expect(bundled.size).toBeGreaterThan(10);
    const listed = new Set(listedPackages());
    expect([...bundled].filter((p) => !listed.has(p)), 'missing from scripts/make-third-party-notices.mjs').toEqual([]);
  });
});
