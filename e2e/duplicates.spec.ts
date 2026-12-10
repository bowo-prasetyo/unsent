import { expect, test, type Page } from '@playwright/test';
import { addFiles, collectErrors, downloadBytes } from './helpers';

/**
 * A "photo" drawn in the browser at any size and format: a red box and a blue
 * disc on a light gradient, optionally moved a little (a retake). `scene`
 * picks another photo altogether.
 */
async function photo(page: Page, o: { width: number; height: number; type: 'image/jpeg' | 'image/png' | 'image/webp'; shift?: [number, number]; scene?: 'product' | 'market' }) {
  const bytes = await page.evaluate(async (o) => {
    const { width: w, height: h } = o;
    const c = new OffscreenCanvas(w, h);
    const x = c.getContext('2d')!;
    const [sx, sy] = o.shift ?? [0, 0];
    if (o.scene === 'market') {
      for (let i = 0; i < 6; i++) {
        x.fillStyle = i % 2 ? '#c8b4a0' : '#5a4632';
        x.fillRect((i * w) / 6, 0, w / 6, h);
      }
      x.fillStyle = '#28aa3c';
      x.fillRect(0.55 * w, 0.1 * h, 0.35 * w, 0.35 * h);
    } else {
      const g = x.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#e6e6e6');
      g.addColorStop(1, '#bebebe');
      x.fillStyle = g;
      x.fillRect(0, 0, w, h);
      x.fillStyle = '#c81e1e';
      x.fillRect((0.2 + sx) * w, (0.3 + sy) * h, 0.3 * w, 0.5 * h);
      x.fillStyle = '#1e3cc8';
      x.beginPath();
      x.arc((0.72 + sx) * w, (0.4 + sy) * h, 0.14 * h, 0, 2 * Math.PI);
      x.fill();
    }
    const b = await c.convertToBlob({ type: o.type, quality: 0.85 });
    return Array.from(new Uint8Array(await b.arrayBuffer()));
  }, o);
  return Buffer.from(bytes);
}

const outputs = (page: Page) => page.getByRole('list', { name: 'Output files' });

test.describe('Find duplicate photos', () => {
  test('keeps the largest of each photo: copies at another size, format or name are left out', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('tools/remove-duplicate-photos');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Remove duplicate photos');
    const big = await photo(page, { width: 1200, height: 900, type: 'image/jpeg' });
    await addFiles(page, [
      { name: 'small.webp', mimeType: 'image/webp', buffer: await photo(page, { width: 400, height: 300, type: 'image/webp' }) },
      { name: 'shoe.jpg', mimeType: 'image/jpeg', buffer: big },
      { name: 'market.png', mimeType: 'image/png', buffer: await photo(page, { width: 800, height: 600, type: 'image/png', scene: 'market' }) },
      { name: 'shoe copy.jpg', mimeType: 'image/jpeg', buffer: big },
      { name: 'shoe-again.png', mimeType: 'image/png', buffer: await photo(page, { width: 600, height: 450, type: 'image/png' }) },
    ]);
    await page.getByRole('button', { name: /^Process/ }).click();
    await expect(page.getByText('2 files ready')).toBeVisible({ timeout: 30_000 });
    await expect(outputs(page).getByRole('listitem')).toHaveCount(2);
    await expect(outputs(page)).toContainText('shoe.jpg');
    await expect(outputs(page)).toContainText('market.png');
    await expect(page.getByText('Found 3 extra copies, in 1 group.')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('lists the copies in a CSV, and keeps every file', async ({ page }) => {
    await page.goto('tools/list-duplicate-photos');
    const big = await photo(page, { width: 1200, height: 900, type: 'image/jpeg' });
    await addFiles(page, [
      { name: 'a.jpg', mimeType: 'image/jpeg', buffer: big },
      { name: 'b.webp', mimeType: 'image/webp', buffer: await photo(page, { width: 400, height: 300, type: 'image/webp' }) },
      { name: 'c.jpg', mimeType: 'image/jpeg', buffer: big },
      { name: 'market.png', mimeType: 'image/png', buffer: await photo(page, { width: 800, height: 600, type: 'image/png', scene: 'market' }) },
    ]);
    // The preset hides the choice of result; the rest can still be chosen.
    await expect(page.getByLabel('Result', { exact: true })).toHaveCount(0);
    await page.getByLabel('Of each set of copies, keep').selectOption('first');
    await page.getByRole('button', { name: /^Process/ }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download duplicates.csv' }).click({ timeout: 30_000 });
    const csv = (await downloadBytes(await download)).toString('utf8');
    expect(csv.trim().split('\r\n')).toEqual([
      'group,file,keep,match,width,height,size',
      `1,a.jpg,true,,1200,900,${big.length}`,
      expect.stringMatching(/^1,b\.webp,false,same picture,400,300,\d+$/),
      `1,c.jpg,false,identical file,1200,900,${big.length}`,
    ]);
  });

  test('a retake is only found when asked for near-identical shots', async ({ page }) => {
    const shots = async () => [
      { name: 'shot-1.jpg', mimeType: 'image/jpeg', buffer: await photo(page, { width: 1600, height: 1200, type: 'image/jpeg' }) },
      { name: 'shot-2.jpg', mimeType: 'image/jpeg', buffer: await photo(page, { width: 1200, height: 900, type: 'image/jpeg', shift: [-0.04, 0.03] }) },
    ];
    await page.goto('tools/remove-duplicate-photos');
    await addFiles(page, await shots());
    await page.getByRole('button', { name: /^Process/ }).click();
    await expect(page.getByText('2 files ready')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('No duplicates were found.')).toBeVisible();

    await page.goto('tools/find-similar-photos');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Find similar photos');
    await addFiles(page, await shots());
    await page.getByRole('button', { name: /^Process/ }).click();
    await expect(page.getByText('1 file ready')).toBeVisible({ timeout: 30_000 });
    // The larger shot is kept.
    await expect(page.getByRole('button', { name: 'Download shot-1.jpg' })).toBeVisible();
    await expect(page.getByText('Found 1 extra copy, in 1 group.')).toBeVisible();
  });
});
