import { expect, test, type Page } from '@playwright/test';
import { detectKindFromBytes } from '../src/core/detect';
import { addFiles, collectErrors, downloadBytes, imageSize } from './helpers';

/** Draw a picture in the browser: a background (or none) and one coloured box. */
async function picture(page: Page, o: { width: number; height: number; bg: string | null; box: [number, number, number, number]; colour: string; type: 'image/png' | 'image/jpeg'; noise?: boolean }) {
  const bytes = await page.evaluate(async (o) => {
    const c = new OffscreenCanvas(o.width, o.height);
    const x = c.getContext('2d')!;
    if (o.bg) {
      x.fillStyle = o.bg;
      x.fillRect(0, 0, o.width, o.height);
    }
    x.fillStyle = o.colour;
    x.fillRect(...o.box);
    if (o.noise) {
      // Fine detail that compresses badly, so a size limit has something to do.
      const d = x.getImageData(0, 0, o.width, o.height);
      let seed = 11;
      for (let i = 0; i < d.data.length; i += 4) {
        seed = (seed * 16807) % 2147483647;
        const n = (seed % 64) - 32;
        d.data[i] = Math.max(0, Math.min(255, d.data[i]! + n));
        d.data[i + 1] = Math.max(0, Math.min(255, d.data[i + 1]! + n));
      }
      x.putImageData(d, 0, 0);
    }
    const b = await c.convertToBlob({ type: o.type, quality: 0.98 });
    return Array.from(new Uint8Array(await b.arrayBuffer()));
  }, o);
  return Buffer.from(bytes);
}

/** RGBA of some pixels of an image, decoded by the browser. */
async function pixels(page: Page, bytes: Uint8Array, points: [number, number][]): Promise<number[][]> {
  return page.evaluate(
    async ({ b, points }) => {
      const bmp = await createImageBitmap(new Blob([new Uint8Array(b)]));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const x = c.getContext('2d')!;
      x.drawImage(bmp, 0, 0);
      return points.map(([px, py]) => Array.from(x.getImageData(px, py, 1, 1).data));
    },
    { b: Array.from(bytes), points },
  );
}

const near = (a: number[], b: number[], tol = 24) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);

async function processOne(page: Page, name: string) {
  await page.getByRole('button', { name: 'Process' }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: `Download ${name}` }).click({ timeout: 60_000 });
  return new Uint8Array(await downloadBytes(await downloadPromise));
}

test.describe('Fit on canvas', () => {
  test('the Shopee page makes a 1280 × 1280 JPEG under 2 MB, centred, nothing cropped', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('tools/shopee-product-image-size');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shopee product image size');
    // The preset's settings are hidden; the margin and trimming are left to choose.
    await expect(page.getByLabel('Size')).toHaveCount(0);
    await expect(page.getByLabel('Trim plain borders first')).toBeVisible();
    const photo = await picture(page, { width: 1600, height: 900, bg: '#ffffff', box: [1000, 200, 400, 500], colour: '#c81414', type: 'image/jpeg' });
    await addFiles(page, [{ name: 'product.png', mimeType: 'image/jpeg', buffer: photo }]);
    const out = await processOne(page, 'product.jpg');
    expect(detectKindFromBytes(out)).toBe('jpeg');
    expect(await imageSize(page, out)).toMatchObject({ width: 1280, height: 1280 });
    expect(out.length).toBeLessThan(2 * 1024 * 1024);
    // Scaled by 0.8 and centred vertically (y + 280): the box is at x 800–1120, y 440–840.
    const [top, box, left, bottom] = await pixels(page, out, [[640, 100], [960, 640], [700, 640], [640, 1200]]);
    expect(near(top!, [255, 255, 255, 255]), `top ${top}`).toBe(true);
    expect(near(box!, [200, 20, 20, 255]), `box ${box}`).toBe(true);
    expect(near(left!, [255, 255, 255, 255]), `left ${left}`).toBe(true);
    expect(near(bottom!, [255, 255, 255, 255]), `bottom ${bottom}`).toBe(true);
    expect(errors).toEqual([]);
  });

  test('the Shopee 3:4 page makes a 960 × 1280 portrait JPEG, centred, nothing cropped', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('tools/shopee-3-4-product-photo-size');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shopee 3:4 product photo size');
    await expect(page.getByLabel('Shape')).toHaveCount(0);
    await expect(page.getByText('Square or 3:4?')).toBeVisible();
    const photo = await picture(page, { width: 1600, height: 900, bg: '#ffffff', box: [1000, 200, 400, 500], colour: '#c81414', type: 'image/jpeg' });
    await addFiles(page, [{ name: 'product.jpg', mimeType: 'image/jpeg', buffer: photo }]);
    const out = await processOne(page, 'product.jpg');
    expect(detectKindFromBytes(out)).toBe('jpeg');
    expect(await imageSize(page, out)).toMatchObject({ width: 960, height: 1280 });
    expect(out.length).toBeLessThan(2 * 1024 * 1024);
    // Scaled by 0.6 to the canvas's width, centred vertically (y + 370): the box is at x 600–840, y 490–790.
    const [top, box, left, bottom] = await pixels(page, out, [[480, 200], [720, 640], [550, 640], [480, 1100]]);
    expect(near(top!, [255, 255, 255, 255]), `top ${top}`).toBe(true);
    expect(near(box!, [200, 20, 20, 255]), `box ${box}`).toBe(true);
    expect(near(left!, [255, 255, 255, 255]), `left ${left}`).toBe(true);
    expect(near(bottom!, [255, 255, 255, 255]), `bottom ${bottom}`).toBe(true);
    expect(errors).toEqual([]);
  });

  test('trims a transparent border and keeps the canvas transparent as PNG', async ({ page }) => {
    await page.goto('tools/square-image');
    const logo = await picture(page, { width: 600, height: 300, bg: null, box: [400, 50, 100, 200], colour: '#1e50dc', type: 'image/png' });
    await addFiles(page, [{ name: 'logo.png', mimeType: 'image/png', buffer: logo }]);
    await page.getByLabel('Trim plain borders first').check();
    await page.getByLabel('Output format').selectOption('png');
    await page.getByLabel('Transparent background').check();
    const out = await processOne(page, 'logo.png');
    expect(detectKindFromBytes(out)).toBe('png');
    // The 100 × 200 box, alone, centred on a 200 × 200 square.
    expect(await imageSize(page, out)).toMatchObject({ width: 200, height: 200 });
    const [side, middle, edge] = await pixels(page, out, [[20, 100], [100, 100], [52, 100]]);
    expect(side![3]).toBe(0);
    expect(near(middle!, [30, 80, 220, 255]), `middle ${middle}`).toBe(true);
    expect(near(edge!, [30, 80, 220, 255]), `edge ${edge}`).toBe(true);
  });

  test('keeps a file under the maximum size, and says when it can’t', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('tools/square-image');
    const big = await picture(page, { width: 2000, height: 2000, bg: '#88aacc', box: [300, 300, 1400, 1400], colour: '#cc8844', type: 'image/jpeg', noise: true });
    const run = async (maxKB: number) => {
      await page.goto('tools/square-image');
      await addFiles(page, [{ name: 'big.jpg', mimeType: 'image/jpeg', buffer: big }]);
      await page.getByLabel('Maximum file size').fill(String(maxKB));
      return processOne(page, 'big.jpg');
    };
    const free = await run(0);
    // A limit well below what quality 90 makes, but within reach.
    const limit = Math.floor((free.length / 1024) * 0.6);
    const fitted = await run(limit);
    expect(fitted.length).toBeLessThanOrEqual(limit * 1024);
    expect(fitted.length).toBeGreaterThan(limit * 1024 * 0.7);
    expect(await imageSize(page, fitted)).toMatchObject({ width: 2000, height: 2000 });
    await expect(page.getByText(`Some images were saved at a lower quality to stay under ${limit.toLocaleString('en')} KB.`)).toBeVisible();
    // Out of reach: the smallest attempt, and a message saying so.
    const tooSmall = await run(10);
    expect(tooSmall.length).toBeGreaterThan(10 * 1024);
    await expect(page.getByText('Some images are larger than 10 KB even at the lowest quality tried. Choose a smaller size, or WebP.')).toBeVisible();
  });

  test('marketplace pages are listed in the directory under their own heading', async ({ page }) => {
    await page.goto('tools/square-image');
    const shops = page.locator('.directory').getByRole('heading', { name: 'Photos for online shops' });
    await expect(shops).toBeVisible();
    await expect(page.locator('.directory').getByRole('link', { name: 'Tokopedia product image size' })).toBeVisible();
    await expect(page.locator('.directory').getByRole('link', { name: 'Fit on canvas' })).toBeVisible();
  });
});
