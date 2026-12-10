import { expect, test, type Page } from '@playwright/test';
import { detectKindFromBytes } from '../src/core/detect';
import { addFiles, collectErrors, downloadBytes, imageSize } from './helpers';

/** A plain picture of one colour, encoded by the browser. */
async function plain(page: Page, width: number, height: number, colour: string, type: 'image/png' | 'image/jpeg') {
  const bytes = await page.evaluate(
    async ({ width, height, colour, type }) => {
      const c = new OffscreenCanvas(width, height);
      const x = c.getContext('2d')!;
      x.fillStyle = colour;
      x.fillRect(0, 0, width, height);
      const b = await c.convertToBlob({ type, quality: 0.95 });
      return Array.from(new Uint8Array(await b.arrayBuffer()));
    },
    { width, height, colour, type },
  );
  return Buffer.from(bytes);
}

/** How many of a grid of sample points differ from `colour`, and the pixels asked for. */
async function inspect(page: Page, bytes: Uint8Array, colour: number[], points: [number, number][] = []) {
  return page.evaluate(
    async ({ b, colour, points }) => {
      const bmp = await createImageBitmap(new Blob([new Uint8Array(b)]));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const x = c.getContext('2d')!;
      x.drawImage(bmp, 0, 0);
      const d = x.getImageData(0, 0, bmp.width, bmp.height).data;
      const differs = (px: number, py: number) => {
        const i = (py * bmp.width + px) * 4;
        return [0, 1, 2].some((k) => Math.abs(d[i + k]! - colour[k]!) > 40);
      };
      // Which ninths of the picture have any changed sample.
      const cells = new Set<string>();
      for (let py = 0; py < bmp.height; py += 4)
        for (let px = 0; px < bmp.width; px += 4) if (differs(px, py)) cells.add(`${Math.floor((px * 3) / bmp.width)},${Math.floor((py * 3) / bmp.height)}`);
      return { cells: [...cells].sort(), pixels: points.map(([px, py]) => Array.from(x.getImageData(px, py, 1, 1).data)) };
    },
    { b: Array.from(bytes), colour, points },
  );
}

async function processOne(page: Page, name: string) {
  await page.getByRole('button', { name: 'Process' }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: `Download ${name}` }).click({ timeout: 60_000 });
  return new Uint8Array(await downloadBytes(await downloadPromise));
}

const GREY = [100, 110, 120];

test.describe('watermarks', () => {
  test('text in the bottom-right corner, and nowhere else', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('tools/add-watermark');
    await addFiles(page, [{ name: 'photo.png', mimeType: 'image/png', buffer: await plain(page, 900, 600, 'rgb(100,110,120)', 'image/png') }]);
    // Run waits for the text.
    await expect(page.getByTestId('run-blocked')).toContainText('Type the text of the watermark.');
    await page.getByLabel('Text', { exact: true }).fill('© Example');
    await page.getByLabel('Size').fill('10');
    await page.getByLabel('Opacity').fill('100');
    const out = await processOne(page, 'photo.png');
    expect(detectKindFromBytes(out)).toBe('png');
    expect(await imageSize(page, out)).toMatchObject({ width: 900, height: 600 });
    const { cells } = await inspect(page, out, GREY);
    // Only the bottom row of the picture, ending at the right edge.
    expect(cells).toContain('2,2');
    expect(cells.every((c) => c.endsWith(',2')), cells.join(' ')).toBe(true);
    expect(errors).toEqual([]);
  });

  test('the ID card page repeats the text across the whole picture', async ({ page }) => {
    await page.goto('tools/watermark-id-card');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Watermark a copy of your ID card');
    // Position and metadata are set by the page.
    await expect(page.getByLabel('Position')).toHaveCount(0);
    await addFiles(page, [{ name: 'id.jpg', mimeType: 'image/jpeg', buffer: await plain(page, 856, 540, 'rgb(100,110,120)', 'image/jpeg') }]);
    await page.getByLabel('Text', { exact: true }).fill('For PT Example job application only, 10/12/2026');
    const out = await processOne(page, 'id.jpg');
    expect(detectKindFromBytes(out)).toBe('jpeg');
    const { cells } = await inspect(page, out, GREY);
    expect(cells).toHaveLength(9);
  });

  test('a logo, chosen from a file, goes in the corner at the size asked', async ({ page }) => {
    await page.goto('tools/add-logo-to-photos');
    await addFiles(page, [{ name: 'shoe.jpg', mimeType: 'image/jpeg', buffer: await plain(page, 1000, 1000, 'rgb(100,110,120)', 'image/jpeg') }]);
    await expect(page.getByTestId('run-blocked')).toContainText('Choose a logo image.');
    const logo = await plain(page, 200, 100, 'rgb(220,30,30)', 'image/png');
    await page.getByLabel('Logo').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logo });
    await expect(page.getByTestId('image-param-preview')).toBeVisible();
    await page.getByLabel('Size').fill('10');
    await page.getByLabel('Opacity').fill('100');
    const out = await processOne(page, 'shoe.jpg');
    // 100 px tall (10% of 1000), 200 wide, 30 px (3%) from the bottom and right edges.
    const { cells, pixels } = await inspect(page, out, GREY, [[870, 920], [760, 920], [870, 860]]);
    expect(cells).toEqual(['2,2']);
    const [inside, leftOf, above] = pixels;
    expect(inside!.slice(0, 3).every((v, i) => Math.abs(v - [220, 30, 30][i]!) < 30), `inside ${inside}`).toBe(true);
    expect(leftOf!.slice(0, 3).every((v, i) => Math.abs(v - GREY[i]!) < 30), `left ${leftOf}`).toBe(true);
    expect(above!.slice(0, 3).every((v, i) => Math.abs(v - GREY[i]!) < 30), `above ${above}`).toBe(true);
  });

  test('a logo that isn’t a picture is refused before it is used', async ({ page }) => {
    await page.goto('tools/add-logo-to-photos');
    await page.getByLabel('Logo').setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
    await expect(page.getByRole('alert').filter({ hasText: 'Choose a PNG, JPEG or WebP image.' })).toBeVisible();
    await expect(page.getByTestId('image-param-preview')).toHaveCount(0);
  });
});
