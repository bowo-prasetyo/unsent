import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { readWorkbook } from '../src/modules/data/xlsx';
import { addFiles, collectErrors, downloadBytes } from './helpers';

/** A workbook saved by LibreOffice: shared strings, styles, cached formulas, a hidden sheet. */
const PEOPLE = readFileSync(new URL('../src/modules/data/fixtures/people-libreoffice.xlsx', import.meta.url));
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

test.describe('Excel', () => {
  test('Excel to CSV: dates, leading zeros and Excel precision survive', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('tools/excel-to-csv');
    await expect(page.getByTestId('file-input')).toHaveAttribute('accept', /\.xlsx/);
    await addFiles(page, [{ name: 'people.xlsx', mimeType: XLSX_MIME, buffer: PEOPLE }]);
    await expect(page.getByRole('list', { name: 'Selected files' })).toContainText('Excel');
    await expect(page.getByLabel('Sheet')).toBeVisible();
    await page.getByRole('button', { name: 'Process' }).click();
    const preview = page.getByLabel('Preview of people.csv');
    // The grid passes through as-is: blank header cells stay blank, spaces are kept (and quoted).
    await expect(preview).toContainText(/^id,name,zip,price,active,joined,start,seen,total,,\s/);
    await expect(preview).toContainText('1,Ana,00123,1.5,true,2024-03-01,09:30:00,2024-03-01T13:45:00,3,,');
    await expect(preview).toContainText('2,"  Bo  ",90210,0.3,false,1999-12-31,17:00:00,2000-01-01T00:00:01,0.6,,');
    await expect(preview).toContainText('gap above,,,,,,,,,,far column');
    await expect(page.getByText(/this workbook has 3 sheets/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('a chosen sheet is converted, and a wrong name lists the real ones', async ({ page }) => {
    await page.goto('tools/excel-to-json');
    await addFiles(page, [{ name: 'people.xlsx', mimeType: XLSX_MIME, buffer: PEOPLE }]);
    await page.getByLabel('Sheet').fill('notes 2024');
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByLabel('Preview of people.json')).toContainText('"note": "first line\\nsecond line"');
    await page.getByLabel('Sheet').fill('Nope');
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText(/No sheet named "Nope"\. Sheets: People, Notes 2024, Secret/)).toBeVisible();
  });

  test('CSV to Excel: real numbers, text zeros, previewed and valid', async ({ page }) => {
    await page.goto('tools/csv-to-excel');
    await addFiles(page, [{ name: 'prices.csv', mimeType: 'text/csv', buffer: Buffer.from('sku,zip,price\nA-1,00123,9.99\nB-2,90210,12\n') }]);
    await page.getByRole('button', { name: 'Process' }).click();
    const sheet = page.getByRole('region', { name: 'Preview of sheet prices' });
    await expect(sheet.getByRole('columnheader')).toHaveText(['sku', 'zip', 'price']);
    await expect(sheet).toContainText('00123');
    // A format change is not a "saving": no misleading size percentage.
    await expect(page.getByText(/% (larger|smaller)/)).toHaveCount(0);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download prices.xlsx' }).click();
    const book = readWorkbook(new Uint8Array(await downloadBytes(await downloadPromise)));
    expect(book.sheets[0]!.rows).toEqual([
      ['sku', 'zip', 'price'],
      ['A-1', '00123', 9.99],
      ['B-2', '90210', 12],
    ]);
  });

  test('combine CSV and JSON files into one workbook, one sheet each', async ({ page }) => {
    await page.goto('tools/merge-csv-into-excel');
    await addFiles(page, [
      { name: 'january.csv', mimeType: 'text/csv', buffer: Buffer.from('day,sales\n1,10\n') },
      { name: 'february.json', mimeType: 'application/json', buffer: Buffer.from('[{"day":1,"sales":12}]') },
    ]);
    await page.getByLabel('Workbook name').fill('sales');
    await page.getByRole('button', { name: 'Process 2 files' }).click();
    await expect(page.getByRole('region', { name: 'Preview of sheet february' })).toContainText('12');
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download sales.xlsx' }).click();
    const book = readWorkbook(new Uint8Array(await downloadBytes(await downloadPromise)));
    expect(book.sheets.map((s) => [s.name, s.rows])).toEqual([
      ['january', [['day', 'sales'], [1, 10]]],
      ['february', [['day', 'sales'], [1, 12]]],
    ]);
  });

  test('export every visible sheet to CSV', async ({ page }) => {
    await page.goto('tools/excel-sheets-to-csv');
    await addFiles(page, [{ name: 'people.xlsx', mimeType: XLSX_MIME, buffer: PEOPLE }]);
    await page.getByRole('button', { name: 'Process' }).click();
    const outputs = page.getByRole('list', { name: 'Output files' });
    await expect(outputs).toContainText('people - People.csv');
    await expect(outputs).toContainText('people - Notes 2024.csv');
    await expect(outputs).not.toContainText('Secret');
    await expect(page.getByText('1 hidden sheet(s) were skipped.')).toBeVisible();
  });

  test('file info describes a workbook', async ({ page }) => {
    await page.goto('tools/file-type-checker');
    await addFiles(page, [{ name: 'people.xlsx', mimeType: XLSX_MIME, buffer: PEOPLE }]);
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByLabel('Preview of people-info.csv')).toContainText('xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,true');
    await expect(page.getByLabel('Preview of people-info.csv')).toContainText('People; Notes 2024; Secret (hidden)');
  });

  test('the spreadsheet preview scrolls inside its box on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('tools/csv-to-excel');
    const wide = Array.from({ length: 12 }, (_, i) => `column number ${i}`).join(',');
    await addFiles(page, [{ name: 'wide.csv', mimeType: 'text/csv', buffer: Buffer.from(`${wide}\n${wide}\n`) }]);
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByRole('region', { name: 'Preview of sheet wide' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
