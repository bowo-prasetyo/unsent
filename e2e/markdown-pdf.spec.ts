import { expect, test, type Page } from '@playwright/test';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { addFiles, collectErrors, downloadBytes, forbidExternalRequests, makeImage } from './helpers';

async function convert(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]): Promise<PDFDocument> {
  await addFiles(page, files);
  await page.getByRole('button', { name: 'Process' }).click();
  const pdf = files.find((f) => /\.md$/.test(f.name))!.name.replace(/\.md$/, '.pdf');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: `Download ${pdf}` }).click();
  const bytes = await downloadBytes(await downloading);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  return PDFDocument.load(bytes);
}

const md = (name: string, text: string) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(text) });

/** The names of the fonts a PDF embeds, without their subset tags. */
const fontNames = (doc: PDFDocument) =>
  [...doc.context.enumerateIndirectObjects()]
    .map(([, o]) => o)
    .filter((o): o is PDFDict => o instanceof PDFDict && o.get(PDFName.of('Type'))?.toString() === '/FontDescriptor')
    .map((o) => String(o.get(PDFName.of('FontName'))).replace(/^\/[A-Z]+\+|-\d+$/g, ''))
    .sort();

test.describe('Markdown to PDF', () => {
  test('turns a Markdown file and its picture into a PDF, with fonts served by the site', async ({ page }) => {
    const errors = collectErrors(page);
    const external = forbidExternalRequests(page);
    await page.goto('tools/markdown-to-pdf');
    const picture = await makeImage(page, 60, 40, 'image/png');
    const source = ['---', 'title: Trip notes', '---', '# Trip notes', '', 'A **bold** start and a [link](https://example.com).', '', '![Map](images/map.png)', '', '## 日本語', '', '東京で会いましょう。', '', '| Day | Place |', '|---|---|', '| 1 | Tokyo |'].join('\n');
    const doc = await convert(page, [md('trip.md', source), { name: 'map.png', mimeType: 'image/png', buffer: picture }]);
    expect(doc.getTitle()).toBe('Trip notes');
    expect(doc.getPage(0).getSize()).toEqual({ width: 595.28, height: 841.89 });
    expect(fontNames(doc)).toEqual(['/NotoSans-Bold', '/NotoSans-Regular', '/NotoSansJP-Bold', '/NotoSansJP-Regular']);
    const images = [...doc.context.enumerateIndirectObjects()].filter(([, o]) => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype'))?.toString() === '/Image');
    expect(images).toHaveLength(1);
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  });

  test('says which pictures are missing', async ({ page }) => {
    await page.goto('tools/markdown-to-pdf');
    await addFiles(page, [md('notes.md', '# Notes\n\n![Chart](chart.png)')]);
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText(/"notes.md" shows a picture that wasn’t added: chart.png/)).toBeVisible();
  });

  test('is offered for a Markdown file dropped on the home page, even one with front matter', async ({ page }) => {
    await page.goto('./');
    await addFiles(page, [md('README.md', '---\ntitle: x\n---\n# Read me\n\n| a | b |\n|---|---|\n')]);
    await expect(page.getByRole('button', { name: /Markdown to PDF/ })).toBeVisible();
  });
});

test('typesets equations with MathJax, loaded from the site itself', async ({ page }) => {
  const errors = collectErrors(page);
  const external = forbidExternalRequests(page);
  await page.goto('tools/markdown-to-pdf');
  const doc = await convert(page, [md('maths.md', '# Formulas\n\nInline $e^{i\\pi} + 1 = 0$ and a chemical equation $\\ce{H2O}$.\n\n$$\nx = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\n$$\n')]);
  // The equations are drawn as outlines: only the text font is embedded, and the page holds many paths.
  expect(fontNames(doc)).toEqual(['/NotoSans-Bold', '/NotoSans-Regular']);
  const contents = doc.getPage(0).node.Contents()!;
  const streams = contents instanceof PDFArray ? contents.asArray().map((r) => doc.context.lookup(r)) : [contents];
  const ops = streams.map((s) => Buffer.from(decodePDFRawStream(s as PDFRawStream).decode()).toString('latin1')).join('\n');
  expect(ops.match(/ c\n/g)?.length ?? 0).toBeGreaterThan(100);
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});
