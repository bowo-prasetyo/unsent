import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { addFiles, collectErrors, downloadBytes, makeImage, makePdf } from './helpers';

test.describe('PDFs and images together', () => {
  test('are offered "Combine into one PDF", in the order shown', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('./');
    await addFiles(page, [
      { name: 'report.pdf', mimeType: 'application/pdf', buffer: await makePdf(2) },
      { name: 'scan.jpg', mimeType: 'image/jpeg', buffer: await makeImage(page, 300, 400, 'image/jpeg') },
    ]);
    await expect(page.getByText('These files are a mix')).toHaveCount(0);
    await page.getByRole('button', { name: /Combine into one PDF/ }).click();
    await expect(page.getByLabel('Page size')).toHaveValue('pdf');
    // Put the scan first.
    await page.getByRole('button', { name: 'Move scan.jpg up' }).click();
    await page.getByRole('button', { name: 'Process 2 files' }).click();
    await expect(page.getByText('Preview of combined.pdf: 3 pages')).toBeVisible();

    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download combined.pdf' }).click();
    const doc = await PDFDocument.load(await downloadBytes(await downloading), { updateMetadata: false });
    // The scan gets the PDF's page size (300×400), then the PDF's own pages follow unchanged.
    expect(doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())])).toEqual([
      [300, 400],
      [300, 400],
      [301, 400],
    ]);
    expect(doc.getTitle()).toBe('Doc with 2 pages');
    expect(errors).toEqual([]);
  });

  test('has its own page', async ({ page }) => {
    await page.goto('tools/combine-pdf-and-images');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Combine PDFs and images into one PDF');
    await addFiles(page, [
      { name: 'a.png', mimeType: 'image/png', buffer: await makeImage(page, 40, 20, 'image/png') },
      { name: 'b.pdf', mimeType: 'application/pdf', buffer: await makePdf(1) },
    ]);
    await page.getByRole('button', { name: 'Process 2 files' }).click();
    await expect(page.getByText('1 file ready')).toBeVisible();
  });
});
