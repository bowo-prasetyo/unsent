import { expect, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { injectMetadata, readOrientation, readSegments, isExif } from '../src/modules/image/jpegMetadata';
import { addFiles, collectErrors, downloadBytes, forbidExternalRequests, imageSize, makeImage, makePdf } from './helpers';

test.describe('universal drop', () => {
  test('suggests operations for dropped PDFs and merges them, entirely offline', async ({ page }) => {
    const external = forbidExternalRequests(page);
    const errors = collectErrors(page);
    const failedUrls: string[] = [];
    page.on('requestfailed', (r) => failedUrls.push(r.url()));
    await page.goto('./');
    // Wait for the service worker to precache the app, then cut the network
    // and reload: everything, including workers and pdf-lib, must come from cache.
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15_000 });
    await page.context().setOffline(true);
    await page.reload();

    await addFiles(page, [
      { name: 'first.pdf', mimeType: 'application/pdf', buffer: await makePdf(2) },
      { name: 'second.pdf', mimeType: 'application/pdf', buffer: await makePdf(3, 500) },
    ]);
    await page.getByRole('button', { name: /Merge PDFs/ }).click();
    await page.getByRole('button', { name: 'Process 2 files' }).click();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download merged.pdf' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('merged.pdf');
    const merged = await PDFDocument.load(await downloadBytes(download), { updateMetadata: false });
    expect(merged.getPages().map((p) => p.getWidth())).toEqual([300, 301, 500, 501, 502]);
    expect(merged.getTitle()).toBe('Doc with 2 pages');

    expect(external).toEqual([]);
    expect(failedUrls).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('reordering files changes merge order', async ({ page }) => {
    await page.goto('tools/pdf.merge');
    await addFiles(page, [
      { name: 'a.pdf', mimeType: 'application/pdf', buffer: await makePdf(1, 100) },
      { name: 'b.pdf', mimeType: 'application/pdf', buffer: await makePdf(1, 200) },
    ]);
    await page.getByRole('button', { name: 'Move b.pdf up' }).click();
    await page.getByRole('button', { name: 'Process 2 files' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download merged.pdf' }).click();
    const merged = await PDFDocument.load(await downloadBytes(await downloadPromise));
    expect(merged.getPages().map((p) => p.getWidth())).toEqual([200, 100]);
  });

  test('mixed selections get generic tools and an explanation', async ({ page }) => {
    await page.goto('./');
    await addFiles(page, [
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') },
      { name: 'doc.pdf', mimeType: 'application/pdf', buffer: await makePdf(1) },
    ]);
    await expect(page.getByText(/mix of Text, PDF/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create ZIP' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Merge PDFs/ })).toHaveCount(0);
  });
});

test.describe('batch image recipe', () => {
  test('resize to 1920×1080, convert to WebP, download ZIP', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('./');
    const files = await Promise.all(
      [0, 1, 2, 3, 4].map(async (i) => ({
        name: `photo-${i}.${i % 2 ? 'jpg' : 'png'}`,
        mimeType: i % 2 ? 'image/jpeg' : 'image/png',
        buffer: await makeImage(page, 4000, 3000, i % 2 ? 'image/jpeg' : 'image/png'),
      })),
    );
    await addFiles(page, files);
    await page.getByRole('combobox', { name: 'Load a workflow' }).selectOption({ label: 'Web-ready photos (1920×1080 WebP)' });
    await expect(page.getByRole('heading', { name: 'Resize images' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Convert images' })).toBeVisible();
    await page.getByRole('button', { name: 'Process 5 files' }).click();
    await expect(page.getByText('5 files ready')).toBeVisible({ timeout: 30_000 });

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download all (ZIP)' }).click();
    const zip = unzipSync(new Uint8Array(await downloadBytes(await downloadPromise)));
    expect(Object.keys(zip).sort()).toEqual(['photo-0.webp', 'photo-1.webp', 'photo-2.webp', 'photo-3.webp', 'photo-4.webp']);
    for (const bytes of Object.values(zip)) {
      expect(strFromU8(bytes.subarray(8, 12))).toBe('WEBP');
      expect(await imageSize(page, bytes)).toEqual({ width: 1440, height: 1080, type: 'webp' });
    }
    expect(errors).toEqual([]);
  });

  test('a recipe that does not type-check cannot run', async ({ page }) => {
    await page.goto('tools/pdf.merge');
    await addFiles(page, [{ name: 'a.png', mimeType: 'image/png', buffer: await makeImage(page, 10, 10, 'image/png') }]);
    await expect(page.getByText('Merge PDFs does not accept png files', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Process' })).toBeDisabled();
    await expect(page.getByTestId('run-blocked')).toHaveText('Step 1 needs attention: Merge PDFs does not accept png files');
  });
});

test.describe('fidelity', () => {
  /** Minimal big-endian Exif segment: Orientation + a Make tag we can look for. */
  function exifSegment(orientation: number): Uint8Array {
    const make = [...Buffer.from('StudioCam\0')];
    const ifdEntries = 2;
    const ifdSize = 2 + ifdEntries * 12 + 4;
    const makeOffset = 8 + ifdSize;
    const u16 = (n: number) => [n >> 8, n & 0xff];
    const u32 = (n: number) => [n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
    const tiff = [
      ...Buffer.from('MM'), ...u16(42), ...u32(8),
      ...u16(ifdEntries),
      ...u16(0x010f), ...u16(2), ...u32(make.length), ...u32(makeOffset),
      ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0,
      ...u32(0),
      ...make,
    ];
    const payload = [...Buffer.from('Exif\0\0'), ...tiff];
    return new Uint8Array([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload]);
  }

  test('JPEG resize keeps EXIF, applies orientation and resets the tag', async ({ page }) => {
    await page.goto('tools/image.resize');
    // 400×200 stored pixels, Exif says "rotate 90° CW" -> displays as 200×400.
    const plain = await makeImage(page, 400, 200, 'image/jpeg');
    const withExif = Buffer.from(injectMetadata(new Uint8Array(plain), { exif: exifSegment(6), icc: [] }));
    await addFiles(page, [{ name: 'rotated.jpg', mimeType: 'image/jpeg', buffer: withExif }]);

    await page.getByLabel('Width').fill('100');
    await page.getByLabel('Height').fill('100');
    await page.getByRole('button', { name: 'Process' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download rotated.jpg' }).click();
    const out = new Uint8Array(await downloadBytes(await downloadPromise));

    expect(await imageSize(page, out)).toEqual({ width: 50, height: 100, type: 'jpeg' });
    const exif = readSegments(out).find(isExif);
    expect(exif, 'EXIF segment preserved').toBeDefined();
    expect(Buffer.from(exif!.bytes).includes(Buffer.from('StudioCam'))).toBe(true);
    expect(readOrientation(exif!.bytes)).toBe(1);
  });

  test('stripping metadata never falls back to the original file, even when re-encoding makes it larger', async ({ page }) => {
    await page.goto('tools/image.compress');
    // A heavily compressed source re-encoded at 100% quality grows, which used to return the original (with its GPS data).
    const source = await page.evaluate(async () => {
      const c = new OffscreenCanvas(200, 200);
      const x = c.getContext('2d')!;
      for (let i = 0; i < 400; i++) {
        x.fillStyle = `hsl(${i * 37},80%,50%)`;
        x.fillRect((i * 13) % 200, (i * 29) % 200, 9, 9);
      }
      const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.2 })).arrayBuffer());
      return Array.from(b);
    });
    const withExif = Buffer.from(injectMetadata(new Uint8Array(source), { exif: exifSegment(1), icc: [] }));
    await addFiles(page, [{ name: 'gps.jpg', mimeType: 'image/jpeg', buffer: withExif }]);
    await page.getByLabel('Metadata').selectOption('strip');
    await page.getByLabel('Quality').fill('100');
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText(/got slightly larger because their metadata had to be removed/)).toBeVisible();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download gps.jpg' }).click();
    const out = new Uint8Array(await downloadBytes(await downloadPromise));
    expect(out.length).toBeGreaterThan(withExif.length);
    expect(readSegments(out).some(isExif)).toBe(false);
  });

  test('metadata can be stripped', async ({ page }) => {
    await page.goto('tools/image.compress');
    const plain = await makeImage(page, 300, 300, 'image/jpeg');
    const withExif = Buffer.from(injectMetadata(new Uint8Array(plain), { exif: exifSegment(1), icc: [] }));
    await addFiles(page, [{ name: 'gps.jpg', mimeType: 'image/jpeg', buffer: withExif }]);
    await page.getByLabel('Metadata').selectOption('strip');
    await page.getByLabel('Quality').fill('40');
    await page.getByRole('button', { name: 'Process' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download gps.jpg' }).click();
    const out = new Uint8Array(await downloadBytes(await downloadPromise));
    expect(readSegments(out).some(isExif)).toBe(false);
  });
});

test('operation URLs still work and link onward to landing pages', async ({ page }) => {
  const response = await page.goto('tools/pdf.split');
  expect(response?.status()).toBe(200);
  const html = await response!.text();
  expect(html).toContain('<title>Split PDF');
  expect(html).toContain('<link rel="canonical" href="http://localhost:4173/unsent/tools/split-pdf" />');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Split PDF');
  await page.getByRole('region', { name: 'More tools' }).getByRole('link', { name: 'Compress images', exact: true }).click();
  await expect(page).toHaveURL(/\/unsent\/tools\/compress-images$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Compress images');
  await page.getByRole('link', { name: 'Unsent', exact: true }).click();
  await expect(page).toHaveURL(/\/unsent\/$/);
});

test('unknown paths still boot the app and show not-found', async ({ page }) => {
  const response = await page.goto('no-such-page');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('no horizontal scrolling at phone width with a recipe loaded', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('./');
  await addFiles(page, [{ name: 'a-very-long-file-name-that-should-be-truncated-nicely.png', mimeType: 'image/png', buffer: await makeImage(page, 20, 20, 'image/png') }]);
  await page.getByRole('combobox', { name: 'Load a workflow' }).selectOption({ index: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
