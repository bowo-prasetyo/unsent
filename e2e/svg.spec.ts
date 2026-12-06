import { expect, test, type Page } from '@playwright/test';
import { addFiles, collectErrors, downloadBytes, forbidExternalRequests } from './helpers';

/**
 * SVG images are drawn by the page (workers can't draw SVG) at the size
 * asked for, as images: scripts never run and nothing outside the file is
 * loaded. The sizing and the copy that is drawn are tested in
 * src/modules/image/svg.test.ts.
 */
const svg = (name: string, text: string) => ({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(text) });

/** What Adobe Illustrator writes: a DOCTYPE with an internal subset, and a viewBox but no width or height. Red left half, blue right half. */
const ILLUSTRATOR = `<?xml version="1.0" encoding="utf-8"?>
<!-- Generator: Adobe Illustrator 24.0.0, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [
	<!ENTITY ns_extend "http://ns.adobe.com/Extensibility/1.0/">
]>
<svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
  <script>document.documentElement.setAttribute('data-ran', 'yes')</script>
  <rect width="100" height="100" fill="#ff0000"/>
  <rect x="100" width="100" height="100" fill="#0000ff"/>
</svg>`;

/** The size and some pixels of an image, decoded in the browser. */
async function inspect(page: Page, bytes: Uint8Array, points: [number, number][]) {
  return page.evaluate(
    async ({ b64, points }) => {
      const blob = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]);
      const bmp = await createImageBitmap(blob);
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const x = c.getContext('2d')!;
      x.drawImage(bmp, 0, 0);
      const px = points.map(([px, py]) => Array.from(x.getImageData(px, py, 1, 1).data.subarray(0, 3)));
      return { width: bmp.width, height: bmp.height, pixels: px };
    },
    { b64: Buffer.from(bytes).toString('base64'), points },
  );
}

async function download(page: Page, name: string): Promise<Uint8Array> {
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: `Download ${name}` }).click();
  return new Uint8Array(await downloadBytes(await downloading));
}

test.describe('SVG images', () => {
  test('an Illustrator SVG converts to a sharp PNG at twice its size, without running its script', async ({ page }) => {
    const errors = collectErrors(page);
    const external = forbidExternalRequests(page);
    await page.goto('tools/svg-to-png');
    await addFiles(page, [svg('logo.svg', ILLUSTRATOR)]);
    await expect(page.getByRole('list', { name: 'Selected files' })).toContainText('SVG');
    // A thumbnail, drawn as an image.
    await expect(page.getByRole('list', { name: 'Selected files' }).locator('img')).toHaveCount(1);
    await page.getByLabel('SVG size').selectOption('2');
    await page.getByRole('button', { name: 'Process' }).click();
    const out = await inspect(page, await download(page, 'logo.png'), [
      [10, 100],
      [199, 100],
      [200, 100],
      [390, 100],
    ]);
    expect(out.width).toBe(400);
    expect(out.height).toBe(200);
    // Drawn at 400 px, not enlarged from 200: the edge between the halves is sharp.
    expect(out.pixels).toEqual([
      [255, 0, 0],
      [255, 0, 0],
      [0, 0, 255],
      [0, 0, 255],
    ]);
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-ran'))).toBeNull();
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  });

  test('Resize draws an icon at exactly the size asked for', async ({ page }) => {
    await page.goto('tools/resize-images');
    const icon = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#008000"/></svg>';
    await addFiles(page, [svg('icon.svg', icon)]);
    await page.getByLabel('Width').fill('512');
    await page.getByLabel('Height').fill('0');
    await page.getByRole('button', { name: 'Process' }).click();
    const out = await inspect(page, await download(page, 'icon.png'), [
      [256, 256],
      [1, 1],
    ]);
    expect(out.width).toBe(512);
    expect(out.height).toBe(512);
    expect(out.pixels[0]).toEqual([0, 128, 0]);
  });

  test('says when an SVG links to files it cannot load, and converts the rest to JPG', async ({ page }) => {
    const external = forbidExternalRequests(page);
    await page.goto('tools/svg-to-jpg');
    const linked = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#ffff00"/><image href="https://example.com/photo.png" width="10" height="10"/></svg>';
    await addFiles(page, [svg('poster.svg', linked)]);
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText(/use images, fonts or stylesheets from other files or websites/)).toBeVisible();
    const out = await inspect(page, await download(page, 'poster.jpg'), [[30, 10]]);
    expect([out.width, out.height]).toEqual([40, 20]);
    expect(out.pixels[0]![0]).toBeGreaterThan(240);
    expect(out.pixels[0]![2]).toBeLessThan(20);
    expect(external).toEqual([]);
  });

  test('a broken SVG fails with a clear reason', async ({ page }) => {
    await page.goto('tools/svg-to-png');
    await addFiles(page, [svg('broken.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect></svg>')]);
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText(/broken\.svg: The browser could not draw this SVG/)).toBeVisible();
  });
});
