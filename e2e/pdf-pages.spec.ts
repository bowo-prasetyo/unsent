import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { addFiles, collectErrors, downloadBytes, forbidExternalRequests, makeImage, makePdf } from './helpers';

const pdf = async (pages: number) => ({ name: 'doc.pdf', mimeType: 'application/pdf', buffer: await makePdf(pages) });

/** Process, download the single result and load it. */
async function runAndLoad(page: Page, download: string): Promise<PDFDocument> {
  await page.getByRole('button', { name: 'Process' }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: `Download ${download}` }).click();
  return PDFDocument.load(await downloadBytes(await downloading), { updateMetadata: false });
}

const pagesField = (page: Page, label: string | RegExp) => page.getByRole('textbox', { name: label });

test.describe('images to PDF', () => {
  test('turns images into one PDF, a page each, and previews it', async ({ page }) => {
    const errors = collectErrors(page);
    const external = forbidExternalRequests(page);
    await page.goto('tools/images-to-pdf');
    await addFiles(page, [
      { name: 'wide.jpg', mimeType: 'image/jpeg', buffer: await makeImage(page, 400, 200, 'image/jpeg') },
      { name: 'tall.png', mimeType: 'image/png', buffer: await makeImage(page, 100, 300, 'image/png') },
    ]);
    await page.getByRole('button', { name: 'Process 2 files' }).click();
    await expect(page.getByText('Preview of images.pdf: 2 pages')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Pages of images.pdf' }).locator('img')).toHaveCount(2);

    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download images.pdf' }).click();
    const doc = await PDFDocument.load(await downloadBytes(await downloading));
    // A4, turned to suit each image.
    expect(doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())])).toEqual([
      [842, 595],
      [595, 842],
    ]);
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  });

  test('is suggested when images are dropped on the home page', async ({ page }) => {
    await page.goto('./');
    await addFiles(page, [{ name: 'a.png', mimeType: 'image/png', buffer: await makeImage(page, 20, 20, 'image/png') }]);
    await page.getByRole('button', { name: /Images to PDF/ }).click();
    await page.getByLabel('Page size').selectOption('image');
    await expect(page.getByLabel('Margin')).toHaveCount(0);
    const doc = await runAndLoad(page, 'images.pdf');
    expect(doc.getPage(0).getWidth()).toBe(15);
  });
});

test.describe('PDF page thumbnails', () => {
  test('the file list shows the first page and the page count', async ({ page }) => {
    await page.goto('tools/merge-pdf');
    await addFiles(page, [await pdf(3)]);
    const row = page.getByRole('list', { name: 'Selected files' }).getByRole('listitem');
    await expect(row).toContainText('PDF · 3 pages');
    await expect(row.locator('.thumb img')).toHaveCount(1);
  });

  test('delete pages by clicking them; the text field follows, and the other way round', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('tools/delete-pdf-pages');
    await addFiles(page, [await pdf(5)]);
    const pages = page.getByRole('list', { name: 'Pages' });
    await expect(pages.locator('img')).toHaveCount(5);
    await page.getByRole('button', { name: 'Delete page 2' }).click();
    await page.getByRole('button', { name: 'Delete page 4' }).click();
    await expect(pagesField(page, 'Pages to delete')).toHaveValue('2, 4');
    await expect(page.getByText('Deleting 2 pages; 3 pages will stay.')).toBeVisible();

    await pagesField(page, 'Pages to delete').fill('1-2');
    await expect(page.getByRole('button', { name: 'Delete page 1' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Delete page 4' })).toHaveAttribute('aria-pressed', 'false');

    // Out-of-range text is explained with the real page count.
    await pagesField(page, 'Pages to delete').fill('9');
    await expect(page.getByText('Page 9 is out of range (document has 5 pages)')).toBeVisible();

    await pagesField(page, 'Pages to delete').fill('1-2');
    const doc = await runAndLoad(page, 'doc.pdf');
    expect(doc.getPages().map((p) => p.getWidth())).toEqual([302, 303, 304]);
    expect(errors).toEqual([]);
  });

  test('reorder pages with the arrows, leave pages out and add them back', async ({ page }) => {
    await page.goto('tools/reorder-pdf-pages');
    await addFiles(page, [await pdf(4)]);
    const field = pagesField(page, 'New page order');
    await expect(field).toHaveValue('1-4');
    await page.getByRole('button', { name: 'Move page 1 later' }).click();
    await expect(field).toHaveValue('2, 1, 3, 4');
    await page.getByRole('button', { name: 'Leave out page 3' }).click();
    await expect(field).toHaveValue('2, 1, 4');
    await expect(page.getByRole('list', { name: 'Pages left out' })).toContainText('3');
    await page.getByRole('button', { name: 'Reverse' }).click();
    await expect(field).toHaveValue('4, 1, 2');
    await page.getByRole('button', { name: 'Add page 3 back' }).click();
    await expect(field).toHaveValue('4, 1-3');
    const doc = await runAndLoad(page, 'doc.pdf');
    expect(doc.getPages().map((p) => p.getWidth())).toEqual([303, 300, 301, 302]);
  });

  test('reorder by dragging a page', async ({ page }) => {
    await page.goto('tools/reorder-pdf-pages');
    await addFiles(page, [await pdf(3)]);
    const order = page.getByRole('list', { name: 'New page order' }).getByRole('listitem');
    await expect(order.locator('img')).toHaveCount(3);
    await order.nth(2).dragTo(order.nth(0));
    await expect(pagesField(page, 'New page order')).toHaveValue('3, 1, 2');
  });

  test('split by clicking between pages', async ({ page }) => {
    await page.goto('tools/split-pdf');
    await addFiles(page, [await pdf(5)]);
    await page.getByLabel('Split into').selectOption('ranges');
    await page.getByRole('button', { name: 'Split after page 2' }).click();
    await expect(pagesField(page, 'Ranges')).toHaveValue('1-2, 3-5');
    await expect(page.getByText('2 files: 1-2, 3-5.')).toBeVisible();
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText('2 files ready')).toBeVisible();

    // From "one file per page", a click joins two pages instead.
    await page.getByLabel('Split into').selectOption('every');
    await page.getByRole('button', { name: 'Split after page 1' }).click();
    await expect(page.getByLabel('Split into')).toHaveValue('ranges');
    await expect(pagesField(page, 'Ranges')).toHaveValue('1-2, 3, 4, 5');
  });

  test('rotate the pages you click, and preview the turn', async ({ page }) => {
    await page.goto('tools/rotate-pdf');
    await addFiles(page, [await pdf(3)]);
    await expect(page.getByText('Rotating all 3 pages.')).toBeVisible();
    await page.getByRole('button', { name: 'Rotate page 2' }).click();
    await expect(pagesField(page, 'Pages')).toHaveValue('2');
    await expect(page.getByRole('button', { name: 'Rotate page 2' }).locator('img')).toHaveAttribute('style', /rotate\(90deg\)/);
    await expect(page.getByRole('button', { name: 'Rotate page 1' }).locator('img')).not.toHaveAttribute('style', /rotate/);
    const doc = await runAndLoad(page, 'doc.pdf');
    expect(doc.getPages().map((p) => p.getRotation().angle)).toEqual([0, 90, 0]);
  });

  test('with several PDFs, pages are typed, since the same numbers apply to each', async ({ page }) => {
    await page.goto('tools/delete-pdf-pages');
    await addFiles(page, [await pdf(2), { ...(await pdf(3)), name: 'other.pdf' }]);
    await expect(page.getByText('The same page numbers are used for each of the 2 files.', { exact: false })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Pages' })).toHaveCount(0);
  });
});
