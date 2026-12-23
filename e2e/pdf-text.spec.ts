import { expect, test, type Page } from '@playwright/test';
import { PDFDocument, PDFHexString, PDFName, StandardFonts } from 'pdf-lib';
import { addFiles, collectErrors, downloadBytes, forbidExternalRequests } from './helpers';

/** A PDF with the given lines on each page. */
async function textPdf(pages: string[][]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([400, 600]);
    lines.forEach((line, i) => line && page.drawText(line, { x: 40, y: 550 - i * 15, size: 12, font }));
  }
  return Buffer.from(await doc.save());
}

/**
 * Japanese in a font the PDF names but doesn't embed, as many Japanese PDFs
 * do: reading it needs PDF.js's character maps, fetched from the site itself.
 */
async function japanesePdf(text: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const info = ctx.obj({});
  info.set(PDFName.of('Registry'), PDFHexString.fromText('Adobe'));
  info.set(PDFName.of('Ordering'), PDFHexString.fromText('Japan1'));
  info.set(PDFName.of('Supplement'), ctx.obj(6));
  const descriptor = ctx.register(ctx.obj({ Type: 'FontDescriptor', FontName: 'KozMinPr6N-Regular', Flags: 4, FontBBox: [0, -120, 1000, 880], ItalicAngle: 0, Ascent: 880, Descent: -120, CapHeight: 700, StemV: 80 }));
  const cid = ctx.obj({ Type: 'Font', Subtype: 'CIDFontType0', BaseFont: 'KozMinPr6N-Regular', FontDescriptor: descriptor });
  cid.set(PDFName.of('CIDSystemInfo'), info);
  const font = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'KozMinPr6N-Regular-UniJIS-UCS2-H', Encoding: 'UniJIS-UCS2-H', DescendantFonts: [ctx.register(cid)] }));
  const page = doc.addPage([400, 600]);
  page.node.setFontDictionary(PDFName.of('F1'), font);
  const hex = [...text].map((c) => c.codePointAt(0)!.toString(16).padStart(4, '0')).join('');
  page.node.set(PDFName.of('Contents'), ctx.register(ctx.stream(`BT /F1 20 Tf 40 500 Td <${hex}> Tj ET`)));
  return Buffer.from(await doc.save());
}

async function convert(page: Page, name: string, buffer: Buffer): Promise<string> {
  await addFiles(page, [{ name, mimeType: 'application/pdf', buffer }]);
  await page.getByRole('button', { name: 'Process' }).click();
  const txt = name.replace(/\.pdf$/, '.txt');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: `Download ${txt}` }).click();
  return (await downloadBytes(await downloading)).toString('utf8');
}

test.describe('PDF to text', () => {
  test('saves the text of each page, with a preview', async ({ page }) => {
    const errors = collectErrors(page);
    const external = forbidExternalRequests(page);
    await page.goto('tools/pdf-to-text');
    const text = await convert(page, 'report.pdf', await textPdf([['Quarterly report', 'for the team', '', 'Sales rose.'], ['Second page']]));
    expect(text).toBe('--- Page 1 ---\n\nQuarterly report\nfor the team\n\nSales rose.\n\n--- Page 2 ---\n\nSecond page\n');
    await expect(page.locator('figure.preview pre')).toContainText('Quarterly report');
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  });

  test('joins paragraph lines when asked', async ({ page }) => {
    await page.goto('tools/pdf-to-text');
    await page.getByLabel('Lines').selectOption('paragraphs');
    await page.getByLabel('Between pages').selectOption('blank');
    const text = await convert(page, 'a.pdf', await textPdf([['This sentence runs', 'over two lines.']]));
    expect(text).toBe('This sentence runs over two lines.\n');
  });

  test('reads Japanese text with the character maps served by the site', async ({ page }) => {
    const errors = collectErrors(page);
    const external = forbidExternalRequests(page);
    await page.goto('tools/pdf-to-text');
    await page.getByLabel('Between pages').selectOption('blank');
    expect(await convert(page, 'ja.pdf', await japanesePdf('日本語のテキスト'))).toBe('日本語のテキスト\n');
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  });

  test('says when a PDF has no text, as a scan has none', async ({ page }) => {
    await page.goto('tools/pdf-to-text');
    await addFiles(page, [{ name: 'scan.pdf', mimeType: 'application/pdf', buffer: await textPdf([[]]) }]);
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText(/"scan.pdf" has no text to extract/)).toBeVisible();
  });

  test('is offered for a PDF dropped on the home page', async ({ page }) => {
    await page.goto('./');
    await addFiles(page, [{ name: 'a.pdf', mimeType: 'application/pdf', buffer: await textPdf([['Hello']]) }]);
    await expect(page.getByRole('button', { name: /PDF to text/ })).toBeVisible();
  });
});
