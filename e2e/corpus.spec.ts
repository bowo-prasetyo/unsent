import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { extractMetadata, hasExifThumbnail, isExif, readExifSummary, readSegments } from '../src/modules/image/jpegMetadata';
import { addFiles, collectErrors, downloadBytes, imageSize } from './helpers';

/** Real-world samples from test/corpus (see its README). */
const corpus = (path: string) => readFileSync(new URL(`../test/corpus/${path}`, import.meta.url));

test.describe('real-world files', () => {
  test('a full-size progressive photo resizes to the right size and keeps its colour profile', async ({ page }) => {
    const errors = collectErrors(page);
    const photo = corpus('photos/philip-oroni-pwQMln1kuLI-unsplash.jpg'); // 4500×3000, progressive, with an ICC profile
    await page.goto('tools/image.resize');
    await addFiles(page, [{ name: 'beach.jpg', mimeType: 'image/jpeg', buffer: photo }]);
    await page.getByRole('button', { name: 'Process' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download beach.jpg' }).click();
    const out = new Uint8Array(await downloadBytes(await downloadPromise));

    expect(await imageSize(page, out)).toEqual({ width: 1620, height: 1080, type: 'jpeg' });
    const icc = extractMetadata(out).icc;
    expect(icc.length).toBeGreaterThan(0);
    expect(Buffer.concat(icc.map((s) => Buffer.from(s)))).toEqual(Buffer.concat(extractMetadata(new Uint8Array(photo)).icc.map((s) => Buffer.from(s))));
    expect(errors).toEqual([]);
  });

  test('a real photo converts to WebP at full size', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('tools/image.convert');
    await addFiles(page, [{ name: 'street.jpg', mimeType: 'image/jpeg', buffer: corpus('photos/sammy-swae-6xrqZnPwo5I-unsplash.jpg') }]);
    await page.getByLabel('Convert to').selectOption('webp');
    await page.getByRole('button', { name: 'Process' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download street.webp' }).click();
    const out = await downloadBytes(await downloadPromise);
    expect(await imageSize(page, out)).toEqual({ width: 2723, height: 4086, type: 'webp' });
    expect(errors).toEqual([]);
  });

  test('a PDF that starts after a text preamble is offered PDF tools and rotates', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('./');
    const name = 'PDF 2.0 with offset start.pdf';
    await addFiles(page, [{ name, mimeType: 'application/pdf', buffer: corpus(`pdf/${name}`) }]);
    await page.getByRole('button', { name: /Rotate PDF pages/ }).click();
    await page.getByRole('button', { name: 'Process' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /^Download .*\.pdf$/ }).first().click();
    const doc = await PDFDocument.load(await downloadBytes(await downloadPromise));
    expect(doc.getPages().map((p) => p.getRotation().angle)).toEqual([90]);
    expect(errors).toEqual([]);
  });
});

test.describe('camera photos', () => {
  const camera = (name: string) => readFileSync(new URL(`../test/corpus/camera/${name}`, import.meta.url));

  test('removing metadata from a camera photo takes out camera, date, thumbnail and comment', async ({ page }) => {
    await page.goto('tools/remove-photo-metadata');
    await addFiles(page, [{ name: 'dinner.jpg', mimeType: 'image/jpeg', buffer: camera('sanyo-vpcsx550.jpg') }]);
    await page.getByRole('button', { name: 'Process' }).click();
    for (const what of ['camera details', 'date taken', 'embedded thumbnail', 'comments']) await expect(page.getByText(`Removed ${what}.`)).toBeVisible();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download dinner.jpg' }).click();
    const out = new Uint8Array(await downloadBytes(await downloadPromise));
    expect(extractMetadata(out).exif).toBeUndefined();
    expect(Buffer.from(out).includes(Buffer.from('SANYO'))).toBe(false);
    expect(Buffer.from(out).includes(Buffer.from('goats cheese'))).toBe(false);
    expect(await imageSize(page, out)).toEqual({ width: 640, height: 480, type: 'jpeg' });
  });

  test('resizing keeps the camera details but not the original thumbnail', async ({ page }) => {
    await page.goto('tools/image.resize');
    await addFiles(page, [{ name: 'nikon.jpg', mimeType: 'image/jpeg', buffer: camera('nikon-e950.jpg') }]);
    await page.getByLabel('Width').fill('400');
    await page.getByLabel('Height').fill('0');
    await page.getByRole('button', { name: 'Process' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download nikon.jpg' }).click();
    const out = new Uint8Array(await downloadBytes(await downloadPromise));
    expect(await imageSize(page, out)).toEqual({ width: 400, height: 300, type: 'jpeg' });
    const exif = readSegments(out).find(isExif)!;
    expect(readExifSummary(exif.bytes)).toMatchObject({ make: 'NIKON', model: 'E950', taken: '2001:04:06 11:51:40' });
    expect(hasExifThumbnail(exif.bytes)).toBe(false);
  });
});
