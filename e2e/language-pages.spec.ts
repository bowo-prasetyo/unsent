// The home page and the tool pages in each language, for search engines (docs/i18n-family.md §7):
// each is served pre-rendered in its language from its folder (/unsent/ja/tools/merge-pdf), the
// folder decides the page's language, its links stay in it, and the language menu goes to the
// page's copy in the language chosen. Only reviewed languages' copies are put before search
// engines (INDEXED_LANGUAGES in src/i18n/pageLanguages.ts): Indonesian and Japanese are.
import { expect, test, type Page } from '@playwright/test';
import { addFiles, makePdf } from './helpers';

const FAMILY_LANGUAGE = 'family.language';
const stored = (page: Page) => page.evaluate((key) => localStorage.getItem(key), FAMILY_LANGUAGE);
const ready = (page: Page) => expect(page.locator('html')).toHaveAttribute('data-ready', 'true');

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

test('a copy is served pre-rendered in its language, before any script runs', async ({ request }) => {
  const response = await request.get('./ja/tools/merge-pdf');
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).toContain('<html lang="ja">');
  expect(html).toContain('<title>PDF ファイルを結合 — 無料・プライベート・アップロード不要 | Unsent</title>');
  expect(html).toContain('<h1>PDF ファイルを結合</h1>');
  expect(html).toContain('<meta property="og:locale" content="ja_JP" />');
  // Reviewed (§7.9): canonical to itself, and naming every copy, English as the default (§7.4).
  expect(html).not.toContain('noindex');
  expect(html).toContain('<link rel="canonical" href="http://localhost:4173/unsent/ja/tools/merge-pdf" />');
  expect(html).toContain('<link rel="alternate" hreflang="en" href="http://localhost:4173/unsent/tools/merge-pdf" />');
  expect(html).toContain('<link rel="alternate" hreflang="id" href="http://localhost:4173/unsent/id/tools/merge-pdf" />');
  expect(html).toContain('<link rel="alternate" hreflang="x-default" href="http://localhost:4173/unsent/tools/merge-pdf" />');
  expect(html).toContain('<meta property="og:locale:alternate" content="en_US" />');
  // Its links stay in its folder.
  expect(html).toContain('href="/unsent/ja/tools/split-pdf"');

  const home = await (await request.get('./id/')).text();
  expect(home).toContain('<html lang="id">');
  expect(home).toContain('data-route="/unsent/id/"');

  const english = await (await request.get('./tools/merge-pdf')).text();
  expect(english).toContain('<html lang="en">');
  expect(english).toContain('<link rel="canonical" href="http://localhost:4173/unsent/tools/merge-pdf" />');
  expect(english).toContain('<link rel="alternate" hreflang="ja" href="http://localhost:4173/unsent/ja/tools/merge-pdf" />');

  // Operation pages point to their landing, and pages without copies name none.
  const operation = await (await request.get('./ja/tools/pdf.merge')).text();
  expect(operation).toContain('<link rel="canonical" href="http://localhost:4173/unsent/ja/tools/merge-pdf" />');
  const privacy = await (await request.get('./privacy')).text();
  expect(privacy).not.toContain('hreflang');

  const sitemap = await (await request.get('./sitemap.xml')).text();
  expect(sitemap).toContain('<loc>http://localhost:4173/unsent/tools/merge-pdf</loc>');
  expect(sitemap).toContain('<loc>http://localhost:4173/unsent/ja/tools/merge-pdf</loc>');
  expect(sitemap).toContain('<loc>http://localhost:4173/unsent/id/</loc>');
  expect(sitemap).toContain('<xhtml:link rel="alternate" hreflang="id" href="http://localhost:4173/unsent/id/tools/merge-pdf" />');
  expect(sitemap).not.toContain('pdf.merge');
});

test('the folder decides: a Japanese page stays Japanese whatever the family chose, and hydrates without errors', async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript((key) => localStorage.getItem(key) ?? localStorage.setItem(key, 'id'), FAMILY_LANGUAGE);
  await page.goto('./ja/tools/merge-pdf');
  await ready(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('PDF ファイルを結合');
  await expect(page.locator('.language-menu select')).toHaveValue('ja');
  // The family's choice is left as it was.
  expect(await stored(page)).toBe('id');
  // A link to another tool keeps the folder, and its language.
  await page.locator('.related-list a').first().click();
  await expect(page).toHaveURL(/\/unsent\/ja\/tools\//);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  // The pages without copies have one address: there, the family's choice decides.
  await page.getByRole('navigation').getByRole('link').first().click();
  await expect(page).toHaveURL(/\/unsent\/library$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  expect(errors).toEqual([]);
});

test('the language menu goes to the page’s copy in that language, and the work on it stays', async ({ page }) => {
  await page.goto('./tools/merge-pdf');
  await ready(page);
  const pdf = (name: string) => makePdf(2).then((buffer) => ({ name, mimeType: 'application/pdf', buffer }));
  await addFiles(page, [await pdf('a.pdf'), await pdf('b.pdf')]);
  const menu = page.locator('.language-menu select');
  await menu.selectOption('ja');
  await expect(page).toHaveURL(/\/unsent\/ja\/tools\/merge-pdf$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('PDF ファイルを結合');
  await expect(page.locator('.run-bar .btn-primary')).toHaveText('2 個のファイルを処理');
  expect(await stored(page)).toBe('ja');
  await menu.selectOption('en');
  await expect(page).toHaveURL(/\/unsent\/tools\/merge-pdf$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Merge PDF files');
  expect(await stored(page)).toBe('en');
});

test('pages without copies have none in a folder; offline, a copy opens in its language', async ({ page, context }) => {
  const response = await page.goto('./ja/library');
  expect(response?.status()).toBe(404);

  await page.goto('./ja/');
  await ready(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15_000 });
  await context.setOffline(true);
  // Not visited before: the cached home page stands in for it, rendered afresh in its language.
  await page.goto('./ja/tools/split-pdf');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/PDF/);
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(/Split/);
  await context.setOffline(false);
});
