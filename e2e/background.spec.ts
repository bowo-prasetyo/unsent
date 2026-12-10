import { expect, test, type Page } from '@playwright/test';
import { addFiles, collectErrors, downloadBytes } from './helpers';

/**
 * A product photo as a phone takes one, drawn in the browser: a paper sweep
 * that darkens towards the top, a shaded bottle with a white label, its soft
 * shadow, saved as a JPEG. Or a busy scene: a pattern up to the edges.
 */
async function productPhoto(page: Page, busy = false): Promise<Buffer> {
  const base64 = await page.evaluate(async (busy) => {
    const [w, h] = [600, 450];
    const canvas = new OffscreenCanvas(w, h);
    const c = canvas.getContext('2d')!;
    const sweep = c.createLinearGradient(0, 0, 0, h);
    sweep.addColorStop(0, '#d9d9d6');
    sweep.addColorStop(1, '#f7f7f5');
    c.fillStyle = sweep;
    c.fillRect(0, 0, w, h);
    if (busy) {
      for (let y = 0; y < h; y += 12) for (let x = 0; x < w; x += 12) {
        c.fillStyle = `hsl(${(x * 7 + y * 3) % 360} 60% ${30 + ((x + y) % 40)}%)`;
        c.fillRect(x, y, 12, 12);
      }
    }
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.25)';
    c.shadowBlur = 18;
    c.shadowOffsetX = 10;
    c.shadowOffsetY = 8;
    const body = c.createLinearGradient(240, 0, 360, 0);
    body.addColorStop(0, '#0c5a3e');
    body.addColorStop(0.4, '#2e9b6f');
    body.addColorStop(1, '#0a4a33');
    c.fillStyle = body;
    c.beginPath();
    c.roundRect(240, 110, 120, 260, 24);
    c.fill();
    c.restore();
    c.fillStyle = '#26745a';
    c.fillRect(280, 70, 40, 45);
    c.fillStyle = '#fbfbf8';
    c.fillRect(255, 200, 90, 80);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }, busy);
  return Buffer.from(base64, 'base64');
}

/** RGBA of a few points of a picture, decoded in the browser. */
async function pixels(page: Page, bytes: Buffer, points: [number, number][]): Promise<number[][]> {
  return page.evaluate(
    async ({ b64, points }) => {
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      const c = canvas.getContext('2d')!;
      c.drawImage(bmp, 0, 0);
      return points.map(([x, y]) => Array.from(c.getImageData(x, y, 1, 1).data));
    },
    { b64: bytes.toString('base64'), points },
  );
}

const CORNERS: [number, number][] = [[2, 2], [597, 2], [2, 447], [597, 447], [100, 225]];
const PRODUCT: [number, number][] = [[300, 160], [300, 240], [300, 340]];

async function processAndDownload(page: Page, name: string): Promise<Buffer> {
  await page.getByRole('button', { name: /^Process/ }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: `Download ${name}` }).click({ timeout: 30_000 });
  return downloadBytes(await download);
}

test.describe('product photo backgrounds', () => {
  test('a grey, uneven backdrop becomes pure white; the bottle and its white label stay', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('tools/white-background-product-photos');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Make product photo backgrounds pure white');
    // The colour is set by the page.
    await expect(page.getByLabel('Colour')).toHaveCount(0);
    await addFiles(page, [{ name: 'bottle.jpg', mimeType: 'image/jpeg', buffer: await productPhoto(page) }]);
    const out = await processAndDownload(page, 'bottle.jpg');
    for (const p of await pixels(page, out, CORNERS)) for (const v of p.slice(0, 3)) expect(v).toBeGreaterThanOrEqual(253);
    const [cap, label, base] = await pixels(page, out, PRODUCT);
    expect(cap![1]).toBeGreaterThan(cap![0]! + 30); // green
    expect(label![0]).toBeGreaterThan(240); // the white label is kept, inside the bottle
    expect(base![1]).toBeGreaterThan(base![0]! + 30);
    expect(errors).toEqual([]);
  });

  test('a transparent background: a JPEG becomes a PNG, see-through around the product', async ({ page }) => {
    await page.goto('tools/remove-plain-background');
    await addFiles(page, [{ name: 'bottle.jpg', mimeType: 'image/jpeg', buffer: await productPhoto(page) }]);
    const out = await processAndDownload(page, 'bottle.png');
    expect(out.subarray(1, 4).toString()).toBe('PNG');
    for (const p of await pixels(page, out, CORNERS)) expect(p[3]).toBe(0);
    for (const p of await pixels(page, out, PRODUCT)) expect(p[3]).toBe(255);
  });

  test('a photo with a busy background is left as it was, and the page says why', async ({ page }) => {
    await page.goto('tools/change-background-colour');
    await addFiles(page, [{ name: 'scene.jpg', mimeType: 'image/jpeg', buffer: await productPhoto(page, true) }]);
    await page.getByLabel('Colour').fill('#ff0000');
    await page.getByRole('button', { name: /^Process/ }).click();
    await expect(page.getByText('Some photos don’t have a plain background, so they were left as they were.', { exact: false })).toBeVisible({ timeout: 30_000 });
  });
});
