import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { addFiles, collectErrors, downloadBytes, forbidExternalRequests, imageSize, makeImage, makePdf } from './helpers';

/** Synthetic iPhone-style photos (scripts/make-heic-fixtures.py). rotated.heic is stored sideways with an 'irot' turn. */
const heic = (name: string) => ({ name, mimeType: 'image/heic', buffer: readFileSync(new URL(`../src/modules/image/fixtures/${name}`, import.meta.url)) });

test.describe('HEIC photos', () => {
  test('are recognised and converted to JPG, upright, in a browser that cannot open them', async ({ page }) => {
    const errors = collectErrors(page);
    const external = forbidExternalRequests(page);
    await page.goto('tools/heic-to-jpg');
    await addFiles(page, [heic('rotated.heic')]);
    const row = page.getByRole('list', { name: 'Selected files' }).getByRole('listitem');
    await expect(row).toContainText('HEIC');
    // Chromium can't show HEIC, so the row falls back to the type badge instead of a broken image.
    await expect(row.locator('.thumb-kind')).toHaveText('HEIC');

    await page.getByRole('button', { name: 'Process' }).click();
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download rotated.jpg' }).click();
    const jpeg = await downloadBytes(await downloading);
    expect(await imageSize(page, jpeg)).toEqual({ width: 48, height: 64, type: 'jpeg' });
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  });

  test('are suggested image tools when dropped, and go into a PDF', async ({ page }) => {
    await page.goto('./');
    await addFiles(page, [heic('photo.heic'), heic('rotated.heic')]);
    await expect(page.getByRole('button', { name: /Convert images/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Remove photo metadata/ })).toHaveCount(0);
    await page.getByRole('button', { name: /Images to PDF/ }).click();
    await page.getByLabel('Page size').selectOption('image');
    await page.getByRole('button', { name: 'Process 2 files' }).click();
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download images.pdf' }).click();
    const doc = await PDFDocument.load(await downloadBytes(await downloading));
    expect(doc.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([
      [48, 36],
      [36, 48],
    ]);
  });
});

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
