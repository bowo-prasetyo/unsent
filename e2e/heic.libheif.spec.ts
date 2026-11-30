import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { addFiles, collectErrors, downloadBytes, forbidExternalRequests, imageSize } from './helpers';

/**
 * Runs against the HEIC_DECODER=libheif build (playwright.config.ts), which
 * includes libheif for browsers without an HEVC decoder, such as the
 * Chromium these tests use. The default build's behaviour is in heic.spec.ts.
 */

/** Synthetic iPhone-style photos (scripts/make-heic-fixtures.py). rotated.heic is stored sideways with an 'irot' turn. */
const heic = (name: string) => ({ name, mimeType: 'image/heic', buffer: readFileSync(new URL(`../src/modules/image/fixtures/${name}`, import.meta.url)) });

test.describe('HEIC photos', () => {
  test('are recognised and converted to JPG, upright, with libheif, in a browser without an HEVC decoder', async ({ page }) => {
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

test.describe('wide-colour HEIC photos', () => {
  test('Display P3 photos are converted to sRGB, matching LittleCMS', async ({ page }) => {
    const samples = JSON.parse(readFileSync(new URL('../src/modules/image/fixtures/display-p3.samples.json', import.meta.url), 'utf8')).samples as { p3: number[]; srgb: number[] }[];
    const expected = samples.find((s) => s.p3.join() === '180,120,60')!.srgb; // the top-left patch
    await page.goto('tools/heic-to-png');
    await addFiles(page, [heic('display-p3.heic')]);
    await page.getByRole('button', { name: 'Process' }).click();
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download display-p3.png' }).click();
    const png = (await downloadBytes(await downloading)).toString('base64');
    const pixel = await page.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      return [...ctx.getImageData(16, 12, 1, 1).data.slice(0, 3)];
    }, png);
    pixel.forEach((v, i) => expect(Math.abs(v - expected[i]!), `channel ${i}: ${pixel} vs ${expected}`).toBeLessThanOrEqual(5));
  });
});
