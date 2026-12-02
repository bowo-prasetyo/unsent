import { expect, test } from '@playwright/test';
import { addFiles, collectErrors } from './helpers';

test.describe('search landing pages', () => {
  test('are fully pre-rendered: content, FAQ, canonical and structured data in the static HTML', async ({ page }) => {
    const response = await page.goto('tools/csv-to-json');
    expect(response?.status()).toBe(200);
    const html = await response!.text();
    expect(html).toContain('<title>CSV to JSON converter — free, private, no upload | Unsent</title>');
    expect(html).toContain('<meta name="description" content="Convert CSV files to JSON in your browser.');
    expect(html).toContain('<link rel="canonical" href="http://localhost:4173/unsent/tools/csv-to-json" />');
    expect(html).toContain('<h1>CSV to JSON converter</h1>');
    expect(html).toContain('Are my files uploaded to a server?');
    expect(html).toContain('href="/unsent/tools/json-to-csv"');
    const ld = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]!));
    expect(ld.map((d) => d['@type'])).toEqual(['WebApplication', 'FAQPage', 'BreadcrumbList']);
  });

  test('read correctly without JavaScript', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto('http://localhost:4173/unsent/tools/merge-pdf');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Merge PDF files');
    await expect(page.getByRole('heading', { name: 'Questions' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Split PDF' }).first()).toBeVisible();
    await context.close();
  });

  test('hydrate cleanly and do the one job they promise', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('tools/csv-to-json');
    await expect(page.getByText('Drop CSV files here')).toBeVisible();
    await expect(page.getByTestId('file-input')).toHaveAttribute('accept', /\.csv/);
    await addFiles(page, [{ name: 'p.csv', mimeType: 'text/csv', buffer: Buffer.from('id,zip\n1,00123\n') }]);
    // The target format is fixed by the page, so its field is hidden.
    await expect(page.getByLabel('Convert to')).toHaveCount(0);
    await expect(page.getByLabel('First row is a header')).toBeVisible();
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByLabel('Preview of p.json')).toContainText('"zip": "00123"');
    expect(errors).toEqual([]);
  });

  test('client-side navigation updates the page, head and preset', async ({ page }) => {
    await page.goto('tools/csv-to-json');
    await page.getByRole('region', { name: 'Related tools' }).getByRole('link', { name: 'JSON to CSV converter' }).click();
    await expect(page).toHaveURL(/\/unsent\/tools\/json-to-csv$/);
    await expect(page).toHaveTitle(/^JSON to CSV converter/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'http://localhost:4173/unsent/tools/json-to-csv');
    await addFiles(page, [{ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from('[{"a":1,"b":{"c":2}}]') }]);
    await expect(page.getByLabel('CSV delimiter')).toBeVisible();
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByLabel('Preview of a.csv')).toContainText('a,b.c');
  });

  test('image landing converts PNG to JPG', async ({ page }) => {
    await page.goto('tools/png-to-jpg');
    const png = await page.evaluate(async () => {
      const c = new OffscreenCanvas(8, 8);
      c.getContext('2d')!.fillRect(0, 0, 4, 4);
      return Array.from(new Uint8Array(await (await c.convertToBlob()).arrayBuffer()));
    });
    await addFiles(page, [{ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(png) }]);
    await expect(page.getByLabel('Background')).toBeVisible();
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByRole('button', { name: 'Download logo.jpg' })).toBeVisible();
  });

  test('sitemap lists canonical pages only, and robots.txt points to it', async ({ request }) => {
    const sitemap = await (await request.get('sitemap.xml')).text();
    expect(sitemap).toContain('<loc>http://localhost:4173/unsent/tools/csv-to-json</loc>');
    expect(sitemap).toContain('<loc>http://localhost:4173/unsent/</loc>');
    expect(sitemap).not.toContain('pdf.merge');
    expect(sitemap).not.toContain('404');
    expect(await (await request.get('robots.txt')).text()).toContain('Sitemap: http://localhost:4173/unsent/sitemap.xml');
  });

  test('a mistyped slug gets a 404 with a suggestion', async ({ page }) => {
    const response = await page.goto('tools/csv-json');
    expect(response?.status()).toBe(404);
    await page.getByRole('link', { name: 'CSV to JSON converter' }).click();
    await expect(page).toHaveURL(/\/unsent\/tools\/csv-to-json$/);
  });
});

test('unrecognised files are kept and get the generic tools', async ({ page }) => {
  await page.goto('./');
  await addFiles(page, [{ name: 'firmware.bin', mimeType: 'application/octet-stream', buffer: Buffer.from([0, 1, 2, 3, 0, 255]) }]);
  await expect(page.getByText(/Skipped/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Checksums (hash)' })).toBeVisible();
});
