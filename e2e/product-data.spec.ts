import { expect, test } from '@playwright/test';
import { addFiles, collectErrors, downloadBytes, makeImage } from './helpers';

const outputs = (page: import('@playwright/test').Page) => page.getByRole('list', { name: 'Output files' });

test.describe('product data', () => {
  test('edit CSV columns: keep, order and rename them, values as written', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('tools/edit-csv-columns');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Remove, reorder and rename CSV columns');
    const csv = 'SKU;Name;Price;Stock\r\n007; Red mug ;1.50;3\r\n;;;\r\n008;Blue mug;2;0\r\n';
    await addFiles(page, [{ name: 'products.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }]);
    await page.getByLabel('Column names').fill('Name > Title, SKU, Price');
    await page.getByRole('button', { name: /^Process/ }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download products.csv' }).click({ timeout: 30_000 });
    expect((await downloadBytes(await download)).toString('utf8')).toBe('Title;SKU;Price\r\nRed mug;007;1.50\r\nBlue mug;008;2\r\n');
    await expect(page.getByText('Removed 1 empty row.')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('a missing column is named, with the columns there are', async ({ page }) => {
    await page.goto('tools/edit-csv-columns');
    await addFiles(page, [{ name: 'p.csv', mimeType: 'text/csv', buffer: Buffer.from('SKU,Name\r\n1,a\r\n') }]);
    await page.getByLabel('Column names').fill('SKU, Colour');
    await page.getByRole('button', { name: /^Process/ }).click();
    await expect(page.getByText('No column called “Colour”. The columns are: “SKU”, “Name”.')).toBeVisible({ timeout: 30_000 });
  });

  test('remove duplicate rows by SKU', async ({ page }) => {
    await page.goto('tools/remove-duplicate-rows');
    await expect(page.getByLabel('Remove duplicate rows')).toHaveCount(0);
    await addFiles(page, [{ name: 'p.csv', mimeType: 'text/csv', buffer: Buffer.from('SKU,Name\r\nA-1,Mug\r\na-1 ,Mug again\r\nB-2,Cup\r\n') }]);
    await page.getByLabel('Duplicates have the same').fill('SKU');
    await page.getByRole('button', { name: /^Process/ }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download p.csv' }).click({ timeout: 30_000 });
    expect((await downloadBytes(await download)).toString('utf8')).toBe('SKU,Name\r\nA-1,Mug\r\nB-2,Cup\r\n');
    await expect(page.getByText('Removed 1 duplicate row.')).toBeVisible();
  });

  test('rename product photos from a CSV by SKU, numbering a product’s photos', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('tools/rename-files-from-csv');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rename files from a CSV or Excel list');
    const jpeg = await makeImage(page, 40, 30, 'image/jpeg');
    await addFiles(page, [
      { name: 'IMG_0412.jpg', mimeType: 'image/jpeg', buffer: jpeg },
      { name: 'IMG_0413.jpg', mimeType: 'image/jpeg', buffer: jpeg },
      { name: 'IMG_0500.jpg', mimeType: 'image/jpeg', buffer: jpeg },
      { name: 'IMG_0600.jpg', mimeType: 'image/jpeg', buffer: jpeg },
      { name: 'products.csv', mimeType: 'text/csv', buffer: Buffer.from('sku,name,photo\r\nMUG-RED,Red mug,IMG_0412\r\nMUG-RED,Red mug,IMG_0413\r\nCUP-BLUE,Blue cup,img_0500.JPG\r\n') },
    ]);
    await page.getByRole('button', { name: /^Process/ }).click();
    await expect(page.getByText('4 files ready')).toBeVisible({ timeout: 30_000 });
    const names = (await outputs(page).getByRole('listitem').allTextContents()).join(' ');
    for (const name of ['MUG-RED.jpg', 'MUG-RED-2.jpg', 'CUP-BLUE.jpg', 'IMG_0600.jpg']) expect(names).toContain(name);
    expect(names).not.toContain('products.csv');
    await expect(page.getByText('Renamed 3 files, from the columns “photo” and “sku”.')).toBeVisible();
    await expect(page.getByText('1 file is not in the list and kept its name.')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('dropping photos and a list together suggests renaming from it', async ({ page }) => {
    await page.goto('');
    const jpeg = await makeImage(page, 40, 30, 'image/jpeg');
    await addFiles(page, [
      { name: 'a.jpg', mimeType: 'image/jpeg', buffer: jpeg },
      { name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from('photo,sku\r\na.jpg,X\r\n') },
    ]);
    await expect(page.getByRole('button', { name: 'Rename files from a list' })).toBeVisible();
  });
});
