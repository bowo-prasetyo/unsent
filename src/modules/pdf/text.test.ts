import { PDFDocument, PDFHexString, PDFName, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeInline } from '../../core/executor';
import { defaultParams } from '../../core/params';
import type { ParamValues, StudioFile } from '../../core/types';
import { createRegistry } from '..';
import { extractText, pageListLabel, pageText, type TextRun } from './text';

const registry = createRegistry();
const signal = new AbortController().signal;
const run = (inputs: StudioFile[], params: ParamValues = {}) =>
  executeInline(registry, 'pdf.to-text', inputs, { ...defaultParams(registry.require('pdf.to-text').params), ...params }, signal);

/** Lines of 12-point text, 14 points apart unless a line is '' (an extra gap). */
function runs(lines: string[], top = 700): TextRun[] {
  let y = top;
  return lines.flatMap((str) => {
    if (str === '') {
      y -= 14;
      return [];
    }
    const run = { str, eol: true, x: 50, y, width: str.length * 6, size: 12 };
    y -= 14;
    return [run];
  });
}

describe('pageText', () => {
  it('keeps lines and puts a blank line between paragraphs', () => {
    const r = runs(['First line', 'second line', '', 'Next paragraph', 'ends here']);
    expect(pageText(r, 'lines')).toBe('First line\nsecond line\n\nNext paragraph\nends here');
    expect(pageText(r, 'paragraphs')).toBe('First line second line\n\nNext paragraph ends here');
  });

  it('puts words broken by a hyphen back together, and keeps real hyphens', () => {
    const r = runs(['An extra-', 'ordinary well-', 'Known case']);
    expect(pageText(r, 'paragraphs')).toBe('An extraordinary well- Known case');
    expect(pageText(r, 'lines')).toBe('An extra-\nordinary well-\nKnown case');
    expect(pageText(runs(['infor\u00AD', 'mation']), 'paragraphs')).toBe('information');
    expect(pageText(runs(['infor\u00AD', 'mation']), 'lines')).toBe('infor-\nmation');
  });

  it('joins Japanese and Chinese lines without spaces', () => {
    expect(pageText(runs(['日本語の文章は', '空白なしで続く。', 'Next']), 'paragraphs')).toBe('日本語の文章は空白なしで続く。Next');
  });

  it('starts a line where the baseline moves, even without a line end', () => {
    const r: TextRun[] = [
      { str: 'Left', eol: false, x: 50, y: 700, width: 24, size: 12 },
      { str: ' ', eol: false, x: 74, y: 700, width: 200, size: 0 },
      { str: 'Right', eol: false, x: 274, y: 700, width: 30, size: 12 },
      { str: 'Below', eol: false, x: 50, y: 686, width: 30, size: 12 },
    ];
    expect(pageText(r, 'lines')).toBe('Left Right\nBelow');
  });

  it('puts a space between text placed apart on a line, and breaks where text goes back left', () => {
    const r: TextRun[] = [
      { str: '$39.60', eol: false, x: 400, y: 700, width: 36, size: 12 },
      { str: '123 Somewhere St', eol: false, x: 50, y: 700, width: 96, size: 12 },
      { str: 'Apple', eol: false, x: 50, y: 680, width: 30, size: 12 },
      { str: '$5.00', eol: true, x: 200, y: 680, width: 30, size: 12 },
    ];
    expect(pageText(r, 'lines')).toBe('$39.60\n123 Somewhere St\nApple $5.00');
  });

  it('starts a paragraph at a new column (the text jumps up)', () => {
    const r = [...runs(['Column one', 'still one']), ...runs(['Column two', 'still two'])];
    expect(pageText(r, 'paragraphs')).toBe('Column one still one\n\nColumn two still two');
  });

  it('starts a paragraph where the text size changes, as after a heading', () => {
    const r: TextRun[] = [
      { str: 'A heading', eol: true, x: 50, y: 700, width: 90, size: 18 },
      { str: 'Body text that', eol: true, x: 50, y: 682, width: 84, size: 12 },
      { str: 'goes on.', eol: true, x: 50, y: 668, width: 48, size: 12 },
    ];
    expect(pageText(r, 'paragraphs')).toBe('A heading\n\nBody text that goes on.');
  });

  it('spells out ligatures and drops control characters', () => {
    expect(pageText(runs(['\uFB01ne \uFB02ow\u0000']), 'lines')).toBe('fine flow');
  });

  it('is empty for a page without text', () => {
    expect(pageText([], 'lines')).toBe('');
    expect(pageText([{ str: ' ', eol: true, x: 0, y: 0, width: 3, size: 0 }], 'lines')).toBe('');
  });
});

it('labels page lists as ranges', () => {
  expect(pageListLabel([1])).toBe('1');
  expect(pageListLabel([2, 3, 4, 7, 9, 10])).toBe('2-4, 7, 9-10');
});

/** A PDF with the given lines on each page ([] makes a page without text). */
async function makePdf(name: string, pages: string[][]): Promise<StudioFile> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([400, 600]);
    let y = 550;
    for (const line of lines) {
      if (line) page.drawText(line, { x: 40, y, size: 12, font });
      y -= 15;
    }
  }
  const bytes = await doc.save();
  return { name, kind: 'pdf', blob: new Blob([bytes as Uint8Array<ArrayBuffer>]) };
}

const textOf = (f: StudioFile) => f.blob.text();

describe('pdf.to-text', () => {
  it('saves the text of every page, with page numbers', async () => {
    const pdf = await makePdf('report.pdf', [['Quarterly report', 'for the team', '', 'Sales rose.'], ['Second page']]);
    const { outputs, warnings } = await run([pdf]);
    expect(warnings).toEqual([]);
    expect(outputs[0]!.name).toBe('report.txt');
    expect(outputs[0]!.kind).toBe('text');
    expect(await textOf(outputs[0]!)).toBe('--- Page 1 ---\n\nQuarterly report\nfor the team\n\nSales rose.\n\n--- Page 2 ---\n\nSecond page\n');
  });

  it('reads the pages asked for, in that order, with the chosen page breaks', async () => {
    const pdf = await makePdf('a.pdf', [['One'], ['Two'], ['Three']]);
    expect(await textOf((await run([pdf], { pages: '3, 1' })).outputs[0]!)).toBe('--- Page 3 ---\n\nThree\n\n--- Page 1 ---\n\nOne\n');
    expect(await textOf((await run([pdf], { pageBreaks: 'blank' })).outputs[0]!)).toBe('One\n\nTwo\n\nThree\n');
    expect(await textOf((await run([pdf], { pageBreaks: 'formfeed' })).outputs[0]!)).toBe('One\n\fTwo\n\fThree\n');
  });

  it('joins paragraph lines when asked', async () => {
    const pdf = await makePdf('a.pdf', [['This sentence runs', 'over two lines.', '', 'Another one.']]);
    expect(await textOf((await run([pdf], { layout: 'paragraphs', pageBreaks: 'blank' })).outputs[0]!)).toBe('This sentence runs over two lines.\n\nAnother one.\n');
  });

  it('warns about pages without text, and refuses a PDF with no text at all', async () => {
    const mixed = await makePdf('mixed.pdf', [['Text'], [], [], ['More']]);
    const { outputs, warnings } = await run([mixed], { pageBreaks: 'blank' });
    expect(await textOf(outputs[0]!)).toBe('Text\n\nMore\n');
    expect(warnings).toEqual(['Pages 2-3 of "mixed.pdf" have no text: they are probably scanned images.']);
    await expect(run([await makePdf('scan.pdf', [[], []])])).rejects.toThrow(/"scan.pdf" has no text to extract/);
  });

  it('names a file that is not a PDF', async () => {
    const bad: StudioFile = { name: 'bad.pdf', kind: 'pdf', blob: new Blob(['%PDF-1.7\nnot really']) };
    await expect(run([bad])).rejects.toThrow('"bad.pdf" could not be read as a PDF.');
  });

  it('reads Japanese text in a font that needs character maps', async () => {
    // A font the PDF names but doesn't embed, with Unicode codes mapped to Adobe-Japan1 characters:
    // reading it needs PDF.js's UniJIS-UCS2-H and Adobe-Japan1-UCS2 maps.
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const cid = ctx.obj({
      Type: 'Font',
      Subtype: 'CIDFontType0',
      BaseFont: 'KozMinPr6N-Regular',
      FontDescriptor: ctx.register(ctx.obj({ Type: 'FontDescriptor', FontName: 'KozMinPr6N-Regular', Flags: 4, FontBBox: [0, -120, 1000, 880], ItalicAngle: 0, Ascent: 880, Descent: -120, CapHeight: 700, StemV: 80 })),
    });
    // CIDSystemInfo strings must be PDF strings, not names.
    const info = ctx.obj({});
    info.set(PDFName.of('Registry'), PDFHexString.fromText('Adobe'));
    info.set(PDFName.of('Ordering'), PDFHexString.fromText('Japan1'));
    info.set(PDFName.of('Supplement'), ctx.obj(6));
    cid.set(PDFName.of('CIDSystemInfo'), info);
    const font = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'KozMinPr6N-Regular-UniJIS-UCS2-H', Encoding: 'UniJIS-UCS2-H', DescendantFonts: [ctx.register(cid)] }));
    const page = doc.addPage([400, 600]);
    page.node.setFontDictionary(PDFName.of('F1'), font);
    const text = '日本語のテキスト';
    const hex = [...text].map((c) => c.codePointAt(0)!.toString(16).padStart(4, '0')).join('');
    const stream = ctx.stream(`BT /F1 20 Tf 40 500 Td <${hex}> Tj ET`);
    page.node.set(PDFName.of('Contents'), ctx.register(stream));
    const bytes = await doc.save();
    const data = { base: `${process.cwd()}/node_modules/pdfjs-dist/`, fetch: false };
    const out = await extractText(bytes, 'ja.pdf', { pages: '', layout: 'lines', pageBreaks: 'blank', data }, signal);
    expect(out.text).toBe(`${text}\n`);
  });
});
