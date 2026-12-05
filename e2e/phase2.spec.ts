import { expect, test } from '@playwright/test';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { addFiles, collectErrors, downloadBytes, makeImage, makePdf } from './helpers';

test.describe('data module', () => {
  test('CSV to JSON with a preview, keeping leading zeros', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('./');
    await addFiles(page, [{ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from('id,zip,name\n1,00123,Ana\n2,90210,Bo\n') }]);
    await page.getByRole('button', { name: /Convert data files/ }).click();
    // JSON-only and output-only settings adapt to the input.
    await expect(page.getByLabel('First row is a header')).toBeVisible();
    await expect(page.getByLabel('Root element name')).toHaveCount(0);
    await page.getByRole('button', { name: 'Process' }).click();

    const preview = page.getByLabel('Preview of people.json');
    await expect(preview).toContainText('"zip": "00123"');
    await expect(preview).toContainText('"id": 1');
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download people.json' }).click();
    expect(JSON.parse((await downloadBytes(await downloadPromise)).toString())).toEqual([
      { id: 1, zip: '00123', name: 'Ana' },
      { id: 2, zip: '90210', name: 'Bo' },
    ]);
    expect(errors).toEqual([]);
  });

  test('invalid JSON fails with a readable error', async ({ page }) => {
    await page.goto('tools/data.convert');
    await addFiles(page, [{ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{"a": ') }]);
    await page.getByLabel('Convert to').selectOption('yaml');
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText(/^broken\.json: Invalid JSON/)).toBeVisible();
  });
});

test.describe('archive module', () => {
  test('zip mixed files, then extract them again with folders and types', async ({ page }) => {
    await page.goto('./');
    await addFiles(page, [
      { name: 'report.pdf', mimeType: 'application/pdf', buffer: await makePdf(2) },
      { name: 'data.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') },
    ]);
    await page.getByRole('button', { name: 'Create ZIP' }).click();
    await page.getByLabel('Archive name').fill('bundle');
    await page.getByRole('button', { name: 'Process 2 files' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download bundle.zip' }).click();
    const zip = await downloadBytes(await downloadPromise);
    expect(Object.keys(unzipSync(new Uint8Array(zip)))).toEqual(['report.pdf', 'data.csv']);

    // Extract a nested archive with junk and a traversal attempt on the tool page.
    await page.goto('tools/archive.extract');
    const nested = Buffer.from(zipSync({ 'docs/readme.txt': strToU8('hi'), '__MACOSX/docs/._readme.txt': strToU8('x'), '../escape.csv': strToU8('a,b\n1,2\n') }));
    await addFiles(page, [{ name: 'nested.zip', mimeType: 'application/zip', buffer: nested }]);
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText('2 files ready')).toBeVisible();
    const outputs = page.getByRole('list', { name: 'Output files' });
    await expect(outputs).toContainText('docs/readme.txt');
    await expect(outputs).toContainText('escape.csv');
    await expect(outputs).not.toContainText('__MACOSX');
    await expect(page.getByText(/file paths? pointed outside the archive folder and w(as|ere) made safe/)).toBeVisible();

    // Extracted files carry their detected types: feeding them back in offers type-aware tools.
    await page.getByRole('button', { name: 'Use as new input' }).click();
    await expect(page.getByRole('list', { name: 'Selected files' })).toContainText('CSV');
  });
});

test.describe('file module', () => {
  test('file info exposes a disguised file type', async ({ page }) => {
    await page.goto('tools/file.info');
    const png = await makeImage(page, 64, 32, 'image/png');
    await addFiles(page, [{ name: 'holiday.jpg', mimeType: 'image/jpeg', buffer: png }]);
    await page.getByRole('button', { name: 'Process' }).click();
    const preview = page.getByLabel('Preview of holiday-info.csv');
    await expect(preview).toContainText('holiday.jpg,png,image/png,false');
    await expect(preview).toContainText(',64,32');
    await expect(page.getByText(/extension that does not match/)).toBeVisible();
  });

  test('checksums match sha256sum and verify a pasted value', async ({ page }) => {
    await page.goto('tools/file.hash');
    await addFiles(page, [{ name: 'abc.txt', mimeType: 'text/plain', buffer: Buffer.from('abc') }]);
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByLabel('Preview of SHA256SUMS.txt')).toContainText('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  abc.txt');

    await page.getByLabel('Output').selectOption('csv');
    await page.getByLabel('Expected checksum (optional)').fill('BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD');
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByLabel('Preview of checksums.csv')).toContainText(',true');
  });

  test('batch rename with numbering, then zip', async ({ page }) => {
    await page.goto('tools/file.rename');
    await addFiles(page, [
      { name: 'IMG_9.png', mimeType: 'image/png', buffer: await makeImage(page, 4, 4, 'image/png') },
      { name: 'IMG_10.png', mimeType: 'image/png', buffer: await makeImage(page, 4, 4, 'image/png') },
    ]);
    await page.getByLabel('New name pattern').fill('beach-{n:2}.{ext}');
    await page.getByRole('combobox', { name: 'Add a step' }).selectOption({ label: 'Create ZIP' });
    await page.getByRole('button', { name: 'Process 2 files' }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download archive.zip' }).click();
    expect(Object.keys(unzipSync(new Uint8Array(await downloadBytes(await downloadPromise))))).toEqual(['beach-01.png', 'beach-02.png']);
  });
});
