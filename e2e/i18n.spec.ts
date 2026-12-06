// The interface's languages (docs/i18n-family.md): the family's rules for choosing one, and the
// pseudo-language check. In the pseudo-language "en-XA" every message comes out accented, a third
// longer and in ⟦brackets⟧ (src/i18n/i18n.ts), so visible text outside brackets was never made
// translatable. Every screen is checked: the frame, the home page, a tool's page with its
// settings, page picker, results and errors (which come from a worker), the library and the
// licences. What is data (file names, previews of results) is the same in every language and is
// marked translate="no", so it isn't checked.
import { expect, test, type Page } from '@playwright/test';
import { addFiles, makePdf } from './helpers';

const FAMILY_LANGUAGE = 'family.language';
const stored = (page: Page) => page.evaluate((key) => localStorage.getItem(key), FAMILY_LANGUAGE);

// Words that are rightly the same in every language: the family's names, keys and the licence.
const NAMES = ['Unsaid', 'Unsent', 'Intact', 'Plumb', 'Instruments', 'MPL', 'PDF', 'PDFs', 'JSON', 'CSV', 'XML', 'YAML', 'ZIP', 'MP', 'KB', 'MB'];

/** Text and labels inside `root` with letters outside ⟦…⟧, apart from the names above. */
async function untranslated(page: Page, root: string): Promise<string[]> {
  return page.evaluate(
    ([names, root]) => {
      const allowed = new Set(names);
      const bad = (text: string) => (text.replace(/⟦[^⟧]*⟧/g, ' ').match(/[A-Za-z]{2,}/g) ?? []).some((w) => !allowed.has(w));
      const out: string[] = [];
      for (const scope of document.querySelectorAll(root)) {
        const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const el = n.parentElement;
          // translate="no" marks data and names; the nearest translate attribute decides.
          if (!el || el.closest('script, style, svg, .language-menu option') || el.closest('[translate]')?.getAttribute('translate') === 'no' || el.getClientRects().length === 0) continue;
          if (bad(n.textContent ?? '')) out.push((n.textContent ?? '').trim());
        }
        for (const el of scope.querySelectorAll('[title], [aria-label], [placeholder]')) {
          if (el.closest('[translate]')?.getAttribute('translate') === 'no') continue;
          for (const attr of ['title', 'aria-label', 'placeholder']) {
            const v = el.getAttribute(attr);
            if (v && bad(v)) out.push(`${attr}: ${v}`);
          }
        }
      }
      return [...new Set(out)];
    },
    [NAMES, root] as const,
  );
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

const pdf = (name: string, pages: number) => makePdf(pages).then((buffer) => ({ name, mimeType: 'application/pdf', buffer }));

test('the header and the footer are all translatable; a pre-rendered page turns to the language without errors', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('./tools/combine-pdf-and-images?lang=en-XA');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-XA');
  await expect(page.getByRole('navigation').getByRole('link').first()).toHaveText(/^⟦/);
  expect(await untranslated(page, '.site-header, .site-footer')).toEqual([]);
  await expect(page).toHaveTitle(/^⟦/);
  expect(errors).toEqual([]);
});

test('the page-not-found page is all translatable', async ({ page }) => {
  await page.goto('./no-such-page?lang=en-XA');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^⟦/);
  expect(await untranslated(page, 'main')).toEqual([]);
});

test('the home page is all translatable: the drop zone, the suggestions and every tool', async ({ page }) => {
  await page.goto('./?lang=en-XA');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^⟦/);
  expect(await untranslated(page, 'main')).toEqual([]);
  await page.getByTestId('file-input').first().setInputFiles([await pdf('a.pdf', 2), await pdf('b.pdf', 1)]);
  await expect(page.locator('.suggestions .chip').first()).toHaveText(/^⟦/);
  expect(await untranslated(page, 'main')).toEqual([]);
});

test('a tool page is all translatable: its settings, its results and the questions', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('./tools/merge-pdf?lang=en-XA');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^⟦/);
  expect(await untranslated(page, 'main')).toEqual([]);
  await page.getByTestId('file-input').first().setInputFiles([await pdf('a.pdf', 2), await pdf('b.pdf', 1)]);
  await page.locator('.run-bar .btn-primary').click();
  await expect(page.locator('.results')).toBeVisible();
  await expect(page.locator('.results-head')).toContainText('⟦');
  expect(await untranslated(page, 'main')).toEqual([]);
  expect(errors).toEqual([]);
});

test('the page picker and an error from a worker speak the language too', async ({ page }) => {
  await page.goto('./tools/delete-pdf-pages?lang=en-XA');
  await page.getByTestId('file-input').first().setInputFiles([await pdf('three.pdf', 3)]);
  await expect(page.locator('.page-picker-head')).toHaveText(/⟦/);
  expect(await untranslated(page, 'main')).toEqual([]);
  // An invalid CSV fails in the worker; its message comes back in the language.
  await page.goto('./tools/csv-to-json?lang=en-XA');
  await page.getByTestId('file-input').first().setInputFiles([{ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n"1,2\n') }]);
  await page.locator('.run-bar .btn-primary').click();
  await expect(page.locator('.results')).toBeVisible();
  expect(await untranslated(page, 'main')).toEqual([]);
});

test('the library and the licences are all translatable', async ({ page }) => {
  await page.goto('./library?lang=en-XA');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^⟦/);
  expect(await untranslated(page, 'main')).toEqual([]);
  await page.goto('./licences?lang=en-XA');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^⟦/);
  expect(await untranslated(page, 'main')).toEqual([]);
});

test('?lang= in the address is for that page only, and never saved', async ({ page }) => {
  await page.goto('./?lang=en-XA');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-XA');
  expect(await stored(page)).toBeNull();
  await page.goto('./');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Library' })).toBeVisible();
});

test('the language another family app chose applies here; a language Unsent has no translation for shows English', async ({ page }) => {
  await page.addInitScript((key) => localStorage.getItem(key) ?? localStorage.setItem(key, 'ja'), FAMILY_LANGUAGE);
  await page.goto('./');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.getByRole('navigation').getByRole('link', { name: 'ライブラリ', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('あらゆるファイル作業を。');
  expect(await stored(page)).toBe('ja');
  // A language no family app translates yet (here French) falls back to English, and the choice is kept.
  await page.evaluate((key) => localStorage.setItem(key, 'fr'), FAMILY_LANGUAGE);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Library' })).toBeVisible();
  expect(await stored(page)).toBe('fr');
});

test('a choice made in another tab, by any family app, applies at once', async ({ page, context }) => {
  await page.goto('./');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  const other = await context.newPage();
  await other.goto('./licences');
  await other.evaluate((key) => localStorage.setItem(key, 'en-XA'), FAMILY_LANGUAGE);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-XA');
  await expect(page.getByRole('navigation').getByRole('link').first()).toHaveText(/^⟦/);
});

test('the language menu chooses for the family, and the work in progress follows', async ({ page }) => {
  await page.goto('./tools/merge-pdf');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await addFiles(page, [await pdf('a.pdf', 2), await pdf('b.pdf', 1)]);
  const menu = page.locator('.language-menu select');
  await expect(menu.locator('option')).toHaveText([/English/, 'English', 'Bahasa Indonesia', '日本語']);
  await menu.selectOption('id');
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  expect(await stored(page)).toBe('id');
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Pustaka', exact: true })).toBeVisible();
  // The files stay, and the page, its tool and its settings are now in Indonesian.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gabungkan berkas PDF');
  await expect(page.locator('.run-bar .btn-primary')).toHaveText('Proses 2 berkas');
  await expect(page).toHaveTitle(/Gabungkan berkas PDF/);
  await menu.selectOption('ja');
  await expect(page.locator('.run-bar .btn-primary')).toHaveText('2 個のファイルを処理');
  await menu.selectOption('');
  expect(await stored(page)).toBe('');
});

test('the pseudo-language, once chosen, is in the menu', async ({ page }) => {
  await page.addInitScript((key) => localStorage.getItem(key) ?? localStorage.setItem(key, 'en-XA'), FAMILY_LANGUAGE);
  await page.goto('./');
  const menu = page.locator('.language-menu select');
  await expect(menu).toHaveValue('en-XA');
  await expect(menu.locator('option').first()).toHaveText(/^⟦/);
  await expect(menu.locator('option').last()).toHaveText('Pseudo (testing)');
});
