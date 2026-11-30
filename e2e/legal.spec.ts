import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { listedPackages } from '../scripts/make-third-party-notices.mjs';
import { addFiles } from './helpers';

const root = new URL('../', import.meta.url);
const LIBHEIF_JS = JSON.parse(readFileSync(new URL('node_modules/libheif-js/package.json', root), 'utf8')).version as string;

test.describe('licences', () => {
  test('the Licences page lists the bundled software, with the HEIC decoder details', async ({ page }) => {
    await page.goto('./');
    await page.getByRole('contentinfo').getByRole('link', { name: 'Licences' }).click();
    await expect(page).toHaveURL(/\/files\/licences$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Licences');
    const table = page.getByRole('table');
    await expect(table.getByRole('row', { name: /libheif in libheif-js 1\.23\.5 LGPL-3\.0/ })).toBeVisible();
    await expect(table.getByRole('row', { name: /libde265 in libheif-js 1\.0\.15 LGPL-3\.0/ })).toBeVisible();
    await expect(table.getByRole('row', { name: /^PDF\.js 6\.5\.438 Apache-2\.0/ })).toBeVisible();
    await expect(page.getByRole('link', { name: 'libde265 1.0.15' })).toHaveAttribute('href', 'https://github.com/strukturag/libde265/tree/v1.0.15');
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

  test('the HEIC decoder is served unmodified, apart from Unsent’s code, and loaded from there', async ({ page, context }) => {
    const vendor = `assets/vendor/libheif-js-${LIBHEIF_JS}/`;
    const served = await page.request.get(`${vendor}libheif-bundle.js`);
    expect(served.headers()['content-type']).toMatch(/javascript/);
    expect(Buffer.from(await served.body()).equals(readFileSync(new URL('node_modules/libheif-js/libheif-wasm/libheif-bundle.mjs', root)))).toBe(true);
    expect((await page.request.get(`${vendor}LICENSE.txt`)).ok()).toBe(true);

    // No bundled chunk contains libheif itself.
    for (const f of readdirSync(new URL('dist/assets/', root)).filter((f) => f.endsWith('.js'))) {
      expect(readFileSync(new URL(`dist/assets/${f}`, root), 'utf8'), f).not.toContain('heif_context_read_from_memory');
    }

    const requested: string[] = [];
    context.on('request', (r) => requested.push(new URL(r.url()).pathname));
    await page.goto('tools/heic-to-jpg');
    await addFiles(page, [{ name: 'photo.heic', mimeType: 'image/heic', buffer: readFileSync(new URL('src/modules/image/fixtures/photo.heic', root)) }]);
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText('1 file ready')).toBeVisible();
    expect(requested).toContain(`/files/${vendor}libheif-bundle.js`);
  });

  test('a copy without the HEIC decoder still works, and says why HEIC photos fail', async ({ page, context }) => {
    await context.route('**/libheif-bundle.js', (route) => route.fulfill({ status: 404, body: 'Not found' }));
    await page.goto('tools/heic-to-jpg');
    await addFiles(page, [{ name: 'photo.heic', mimeType: 'image/heic', buffer: readFileSync(new URL('src/modules/image/fixtures/photo.heic', root)) }]);
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText(/photo\.heic: "photo\.heic" could not be read as a HEIC photo: this browser can’t read HEIC photos, and the HEIC decoder could not be loaded/)).toBeVisible();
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
