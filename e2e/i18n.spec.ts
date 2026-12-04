// The interface's languages (docs/i18n-family.md): the family's rules for choosing one, and the
// pseudo-language check. In the pseudo-language "en-XA" every message comes out accented, a third
// longer and in ⟦brackets⟧ (src/i18n/i18n.ts), so visible text outside brackets was never made
// translatable. The parts listed here are checked; the list grows until it is every screen (the
// tools' own pages are in English for now). Next: the home page, then the workspace's frame.
import { expect, test, type Page } from '@playwright/test';

const FAMILY_LANGUAGE = 'family.language';
const stored = (page: Page) => page.evaluate((key) => localStorage.getItem(key), FAMILY_LANGUAGE);

// Words that are rightly the same in every language: the family's names, keys and the licence.
const NAMES = ['Unsaid', 'Unsent', 'Intact', 'Plumb'];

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
          if (!el || el.closest('script, style, svg, select.language-menu option, .language-menu option') || el.getClientRects().length === 0) continue;
          if (bad(n.textContent ?? '')) out.push((n.textContent ?? '').trim());
        }
        for (const el of scope.querySelectorAll('[title], [aria-label], [placeholder]')) {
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

test('the header and the footer are all translatable; a pre-rendered page turns to the language without errors', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('./tools/combine-pdf-and-images?lang=en-XA');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-XA');
  await expect(page.getByRole('navigation').getByRole('link').first()).toHaveText(/^⟦/);
  expect(await untranslated(page, '.site-header, .site-footer')).toEqual([]);
  expect(errors).toEqual([]);
});

test('the page-not-found page is all translatable', async ({ page }) => {
  await page.goto('./no-such-page?lang=en-XA');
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

test('the language another family app chose applies here; a language Unsent has no translation for yet shows English', async ({ page }) => {
  await page.addInitScript((key) => localStorage.getItem(key) ?? localStorage.setItem(key, 'ja'), FAMILY_LANGUAGE);
  await page.goto('./');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Library' })).toBeVisible();
  expect(await stored(page)).toBe('ja');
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

test('the language menu, once there is a choice, chooses for the family', async ({ page }) => {
  // With English only, there is no menu; the pseudo-language, once chosen, makes one.
  await page.goto('./');
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('.language-menu')).toHaveCount(0);
  await page.evaluate((key) => localStorage.setItem(key, 'en-XA'), FAMILY_LANGUAGE);
  await page.reload();
  const menu = page.locator('.language-menu select');
  await expect(menu).toHaveValue('en-XA');
  await expect(menu.locator('option').first()).toHaveText(/^⟦/);
  await menu.selectOption('');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect(await stored(page)).toBe('');
  // English only again: no menu.
  await expect(page.locator('.language-menu')).toHaveCount(0);
});
