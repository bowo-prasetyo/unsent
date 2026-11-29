import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { extractMetadata } from '../src/modules/image/jpegMetadata';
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
