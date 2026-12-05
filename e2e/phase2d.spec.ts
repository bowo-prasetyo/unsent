import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import { detectKindFromBytes } from '../src/core/detect';
import { injectMetadata, isExif, readExifSummary, readOrientation, readSegments } from '../src/modules/image/jpegMetadata';
import { addFiles, collectErrors, downloadBytes, imageSize, makeImage } from './helpers';

const u16 = (n: number) => [n >> 8, n & 0xff];
const u32 = (n: number) => [n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
/** Exif APP1 with a camera make, an orientation and a GPS pointer. */
function exifWithGps(orientation: number): Uint8Array {
  const make = [...Buffer.from('PhoneCam\0')];
  const tiff = [0x4d, 0x4d, ...u16(42), ...u32(8), ...u16(3), ...u16(0x010f), ...u16(2), ...u32(make.length), ...u32(8 + 2 + 36 + 4), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0, ...u16(0x8825), ...u16(4), ...u32(1), ...u32(0), ...u32(0), ...make];
  const payload = [...Buffer.from('Exif\0\0'), ...tiff];
  return new Uint8Array([0xff, 0xe1, ...u16(payload.length + 2), ...payload]);
}
/** Bytes from the start-of-scan marker on: the compressed image itself. */
const imageData = (jpeg: Uint8Array) => {
  for (let i = 2; i < jpeg.length - 1; i++) if (jpeg[i] === 0xff && jpeg[i + 1] === 0xda) return Buffer.from(jpeg.subarray(i));
  throw new Error('no SOS');
};

test.describe('remove photo metadata (lossless)', () => {
  test('removes GPS and camera data, keeps orientation, and leaves the image bytes identical', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('tools/remove-photo-metadata');
    const photo = Buffer.from(injectMetadata(new Uint8Array(await makeImage(page, 400, 200, 'image/jpeg')), { exif: exifWithGps(6), icc: [] }));
    expect(readExifSummary(readSegments(photo).find(isExif)!.bytes).hasGps).toBe(true);
    await addFiles(page, [{ name: 'holiday.jpg', mimeType: 'image/jpeg', buffer: photo }]);
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText('Removed GPS location.')).toBeVisible();
    await expect(page.getByText('Removed camera details.')).toBeVisible();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download holiday.jpg' }).click();
    const out = new Uint8Array(await downloadBytes(await downloadPromise));

    const exif = readSegments(out).find(isExif)!;
    const summary = readExifSummary(exif.bytes);
    expect(summary).toMatchObject({ hasGps: false, orientation: 6 });
    expect(summary.make).toBeUndefined();
    expect(readOrientation(exif.bytes)).toBe(6);
    expect(imageData(out).equals(imageData(photo))).toBe(true);
    // Still displays upright: 400×200 stored, rotated 90° by orientation 6.
    expect(await imageSize(page, out)).toEqual({ width: 200, height: 400, type: 'jpeg' });
    expect(errors).toEqual([]);
  });
});

test.describe('WebAssembly encoders', () => {
  test('the page may compile WebAssembly under its Content-Security-Policy', async ({ page }) => {
    await page.goto('./');
    const ok = await page.evaluate(() => WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).then(() => true));
    expect(ok).toBe(true);
  });

  test('AVIF output is a valid AVIF that browsers display', async ({ page }) => {
    await page.goto('tools/png-to-avif');
    await addFiles(page, [{ name: 'logo.png', mimeType: 'image/png', buffer: await makeImage(page, 320, 240, 'image/png') }]);
    await expect(page.getByLabel('Encoder')).toHaveCount(0); // AVIF always uses libavif
    await page.getByRole('button', { name: 'Process' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download logo.avif' }).click({ timeout: 60_000 });
    const out = new Uint8Array(await downloadBytes(await downloadPromise));
    expect(detectKindFromBytes(out)).toBe('avif');
    expect(await imageSize(page, out)).toMatchObject({ width: 320, height: 240 });
  });

  test('MozJPEG makes a smaller JPEG than the browser at the same quality', async ({ page }) => {
    await page.goto('tools/compress-images');
    const textured = await page.evaluate(async () => {
      const c = new OffscreenCanvas(900, 600);
      const x = c.getContext('2d')!;
      const g = x.createLinearGradient(0, 0, 900, 600);
      g.addColorStop(0, '#3b6ea5');
      g.addColorStop(1, '#e8b04a');
      x.fillStyle = g;
      x.fillRect(0, 0, 900, 600);
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (let i = 0; i < 600; i++) {
        x.fillStyle = `hsla(${rnd() * 360},60%,50%,0.5)`;
        x.beginPath();
        x.arc(rnd() * 900, rnd() * 600, 5 + rnd() * 60, 0, Math.PI * 2);
        x.fill();
      }
      const b = await c.convertToBlob({ type: 'image/jpeg', quality: 0.98 });
      return Array.from(new Uint8Array(await b.arrayBuffer()));
    });
    const sizes: Record<string, number> = {};
    for (const encoder of ['browser', 'wasm']) {
      await page.goto('tools/compress-images');
      await addFiles(page, [{ name: 'shot.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(textured) }]);
      await page.getByLabel('Encoder').selectOption(encoder);
      await page.getByRole('button', { name: 'Process' }).click();
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download shot.jpg' }).click({ timeout: 60_000 });
      const out = new Uint8Array(await downloadBytes(await downloadPromise));
      expect(detectKindFromBytes(out)).toBe('jpeg');
      sizes[encoder] = out.length;
    }
    expect(sizes.wasm!).toBeLessThan(sizes.browser! * 0.9);
  });
});

test('streaming checksum of a 512 MB file matches, with progress inside the file', async ({ page }) => {
  test.setTimeout(120_000);
  const MB = 1 << 20;
  const chunk = new Uint8Array(MB).map((_, i) => (i * 7) & 0xff);
  const hash = createHash('sha256');
  for (let i = 0; i < 512; i++) hash.update(chunk);
  const expected = hash.digest('hex');

  await page.goto('tools/sha256-checksum');
  // Build the file inside the browser (sending 512 MB over the test protocol would be slow).
  await page.evaluate(() => {
    const MB = 1 << 20;
    const chunk = new Uint8Array(MB).map((_, i) => (i * 7) & 0xff);
    const file = new File(Array.from({ length: 512 }, () => chunk), 'disk.img');
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.querySelector<HTMLInputElement>('[data-testid="file-input"]')!;
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    // Record every progress value the bar shows.
    (window as unknown as { seen: number[] }).seen = [];
    new MutationObserver(() => {
      const bar = document.querySelector('[role="progressbar"]');
      if (bar) (window as unknown as { seen: number[] }).seen.push(Number(bar.getAttribute('aria-valuenow')));
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-valuenow'] });
  });
  await expect(page.getByRole('list', { name: 'Selected files' })).toContainText('512 MB');
  await page.getByRole('button', { name: 'Process' }).click();
  await expect(page.getByLabel('Preview of SHA256SUMS.txt')).toContainText(`${expected}  disk.img`, { timeout: 90_000 });
  const seen = await page.evaluate(() => (window as unknown as { seen: number[] }).seen);
  expect(seen.some((v) => v > 0 && v < 100), `progress values: ${seen.join(',')}`).toBe(true);
});

test.describe('save to folder', () => {
  // The native folder picker can't be automated, so hand the app a real directory from the
  // browser's origin-private file system, which implements the same File System Access API.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker = async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle('picked', { create: true });
    });
  });

  test('writes every result, with folders, and never overwrites', async ({ page }) => {
    await page.goto('tools/unzip-files');
    await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('picked', { recursive: true }).catch(() => {}));
    const zip = Buffer.from(zipSync({ 'docs/readme.txt': strToU8('hello'), 'data.csv': strToU8('a,b\n1,2\n') }));
    await addFiles(page, [{ name: 'bundle.zip', mimeType: 'application/zip', buffer: zip }]);
    await page.getByRole('button', { name: 'Process' }).click();
    await page.getByRole('button', { name: 'Save to folder…' }).click();
    await expect(page.getByText('Saved 2 files to “picked”.')).toBeVisible();

    const listing = await page.evaluate(async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('picked');
      const read = async (dir: FileSystemDirectoryHandle, name: string) => (await (await dir.getFileHandle(name)).getFile()).text();
      return { readme: await read(await root.getDirectoryHandle('docs'), 'readme.txt'), csv: await read(root, 'data.csv') };
    });
    expect(listing).toEqual({ readme: 'hello', csv: 'a,b\n1,2\n' });

    await page.getByRole('button', { name: 'Save to folder…' }).click();
    await expect(page.getByText('Saved 2 files to “picked”. 2 got a new name because files with those names already existed.')).toBeVisible();
    const names = await page.evaluate(async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('picked');
      const out: string[] = [];
      for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) out.push(name);
      return out.sort();
    });
    expect(names).toEqual(['data (2).csv', 'data.csv', 'docs']);
  });
});
