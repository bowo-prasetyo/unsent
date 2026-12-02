import { expect, test } from '@playwright/test';

test.describe('links to Unsaid, the sister app for text', () => {
  test('pages with a counterpart link to it, in the pre-rendered HTML too', async ({ page }) => {
    for (const [path, href, name] of [
      ['tools/csv-to-json', 'https://bowo-prasetyo.github.io/unsaid/csv-to-json', 'Unsaid’s CSV to JSON'],
      ['tools/xml-to-json', 'https://bowo-prasetyo.github.io/unsaid/xml-to-json', 'Unsaid’s XML to JSON'],
      ['tools/sha256-checksum', 'https://bowo-prasetyo.github.io/unsaid/hash-generator', 'Unsaid’s hash generator'],
      ['tools/json-minifier', 'https://bowo-prasetyo.github.io/unsaid/json-formatter', 'Unsaid’s JSON formatter'],
    ] as const) {
      const response = await page.goto(path);
      expect(await response!.text(), path).toContain(`href="${href}"`);
      const note = page.getByRole('complementary', { name: 'For pasted text' });
      await expect(note.getByRole('link', { name })).toHaveAttribute('href', href);
    }
  });

  test('pages without one have no note, and every page links to Unsaid in its footer', async ({ page }) => {
    await page.goto('tools/merge-pdf');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Merge PDF files');
    await expect(page.getByRole('complementary', { name: 'For pasted text' })).toHaveCount(0);
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Unsaid' })).toHaveAttribute('href', 'https://bowo-prasetyo.github.io/unsaid/');
  });
});
