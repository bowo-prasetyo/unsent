/**
 * Real-world sample files (test/corpus, see its README). Synthetic fixtures
 * test what we thought of; these test what people actually have.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDocument, PDFDict, PDFName } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { detectKind } from './core/detect';
import { executeInline } from './core/executor';
import { assess, deviceBudget, type InputInfo } from './core/memory';
import { defaultParams } from './core/params';
import type { ParamValues, StudioFile } from './core/types';
import { createRegistry } from './modules';
import { readWorkbook, writeWorkbook, type Cell } from './modules/data/xlsx';
import { readImageSize } from './modules/image/imageInfo';
import { extractMetadata, hasExifThumbnail, isExif, readExifSummary, readSegments } from './modules/image/jpegMetadata';
import { stripJpeg } from './modules/image/stripMetadata';
import { readInfoText } from './modules/pdf/pdfDoc';

const CORPUS = new URL('../test/corpus/', import.meta.url);
const dir = (sub: string) => new URL(`${sub}/`, CORPUS);
const list = (sub: string, ext: string) => readdirSync(dir(sub)).filter((n) => n.endsWith(ext)).sort();
const bytesOf = (sub: string, name: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(name), dir(sub))));
const fileOf = (sub: string, name: string, kind: StudioFile['kind']): StudioFile => ({ name, kind, blob: new Blob([bytesOf(sub, name) as Uint8Array<ArrayBuffer>]) });

const registry = createRegistry();
const signal = new AbortController().signal;
const run = (opId: string, inputs: StudioFile[], params: ParamValues = {}) =>
  executeInline(registry, opId, inputs, { ...defaultParams(registry.require(opId).params), ...params }, signal);

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

const PDF_PAGES: Record<string, number> = {
  'PDF 2.0 UTF-8 string and annotation.pdf': 1,
  'PDF 2.0 image with BPC.pdf': 1,
  'PDF 2.0 via incremental save.pdf': 1,
  'PDF 2.0 with offset start.pdf': 1,
  'PDF 2.0 with page level output intent.pdf': 2,
  'Simple PDF 2.0 file.pdf': 1,
  'index.pdf': 1,
  'index2.pdf': 2,
  'invoicesample.pdf': 1,
  'magic.pdf': 2,
  'pdf20-utf8-test.pdf': 1,
  'somatosensory.pdf': 4,
};
const WITH_BOOKMARKS = new Set(['index.pdf', 'index2.pdf', 'magic.pdf', 'pdf20-utf8-test.pdf', 'somatosensory.pdf']);

/** The Info dictionary's entries as raw bytes, so encodings can be compared exactly. */
async function rawInfo(file: StudioFile): Promise<Record<string, string>> {
  const doc = await PDFDocument.load(new Uint8Array(await file.blob.arrayBuffer()), { updateMetadata: false });
  const info = doc.context.lookup(doc.context.trailerInfo.Info);
  const out: Record<string, string> = {};
  if (info instanceof PDFDict) for (const [k, v] of info.entries()) out[k.decodeText()] = String(doc.context.lookup(v) ?? v);
  return out;
}

describe('corpus: PDF', () => {
  const names = list('pdf', '.pdf');
  it('has the expected files', () => expect(names).toEqual(Object.keys(PDF_PAGES).sort()));

  it.each(names)('%s is detected as a PDF', async (name) => {
    expect(await detectKind(fileOf('pdf', name, 'unknown').blob, name)).toBe('pdf');
  });

  it.each(names)('%s: rotate edits in place, keeping every page and the bookmarks', async (name) => {
    const { outputs, warnings } = await run('pdf.rotate', [fileOf('pdf', name, 'pdf')], { angle: '90' });
    const doc = await PDFDocument.load(new Uint8Array(await outputs[0]!.blob.arrayBuffer()));
    expect(doc.getPageCount()).toBe(PDF_PAGES[name]);
    expect(doc.getPages().map((p) => p.getRotation().angle % 360)).toEqual(Array(PDF_PAGES[name]).fill(90));
    expect(Boolean(doc.catalog.get(PDFName.of('Outlines')))).toBe(WITH_BOOKMARKS.has(name));
    expect(warnings).toEqual([]);
  });

  it.each(names)('%s: split gives one file per page with the document info intact', async (name) => {
    const input = fileOf('pdf', name, 'pdf');
    const { outputs, warnings } = await run('pdf.split', [input]);
    expect(outputs).toHaveLength(PDF_PAGES[name]!);
    // New documents can't carry the bookmarks over yet, and say so.
    expect(warnings.some((w) => /bookmarks/.test(w))).toBe(WITH_BOOKMARKS.has(name));
    const original = await rawInfo(input);
    for (const out of outputs) expect(await rawInfo(out)).toEqual(original);
  });

  it('merges the whole corpus into one document', async () => {
    const inputs = names.map((n) => fileOf('pdf', n, 'pdf'));
    const { outputs } = await run('pdf.merge', inputs, { fileName: 'all.pdf' });
    const doc = await PDFDocument.load(new Uint8Array(await outputs[0]!.blob.arrayBuffer()));
    expect(doc.getPageCount()).toBe(Object.values(PDF_PAGES).reduce((a, b) => a + b, 0));
  });

  it('reverses a multi-page file', async () => {
    const { outputs } = await run('pdf.reorder', [fileOf('pdf', 'somatosensory.pdf', 'pdf')], { pages: 'last-1' });
    expect((await PDFDocument.load(new Uint8Array(await outputs[0]!.blob.arrayBuffer()))).getPageCount()).toBe(4);
  });

  it('reads PDF 2.0 UTF-8 document info as text', async () => {
    const input = fileOf('pdf', 'pdf20-utf8-test.pdf', 'pdf');
    const doc = await PDFDocument.load(new Uint8Array(await input.blob.arrayBuffer()), { updateMetadata: false });
    expect(readInfoText(doc, 'Author')).toBe('Peter Wyatt');
    expect(readInfoText(doc, 'Subject')).toBe('PDF 2.0 UTF-8 test file');
    const { outputs } = await run('file.info', [input], { format: 'json' });
    const row = JSON.parse(await outputs[0]!.blob.text())[0];
    expect(row).toMatchObject({ type: 'pdf', pages: 1, author: 'Peter Wyatt', producer: 'By hand' });
    expect(row.title).not.toMatch(/ï»¿/);
  });

  it('keeps UTF-8 dates and strings byte-for-byte when splitting', async () => {
    const input = fileOf('pdf', 'pdf20-utf8-test.pdf', 'pdf');
    const { outputs } = await run('pdf.split', [input]);
    const info = await rawInfo(outputs[0]!);
    // This file stores even its dates as UTF-8 with a byte-order mark; they must survive untouched.
    expect(info.CreationDate).toContain("D:20211230134641+11'00'");
    expect(info.ModDate).toContain("D:20211230134824+11'00'");
  });

  it('extracts the text of every file that has some', async () => {
    // A phrase from each file, as PDF.js reads it (pdftotext reads the same words).
    const phrases: Record<string, string> = {
      'PDF 2.0 image with BPC.pdf': 'It should appear orange and black',
      'PDF 2.0 via incremental save.pdf': 'PDF 2.0 Words Have Spacing',
      'PDF 2.0 with offset start.pdf': 'This is a PDF 2.0 document',
      'PDF 2.0 with page level output intent.pdf': '--- Page 2 ---\n\nThis image is placed at an effective resolution of 16.7dpi',
      'Simple PDF 2.0 file.pdf': 'Hello World',
      'index.pdf': 'Invoice date: Nov 26, 2016',
      'index2.pdf': 'Prince supports JavaScript so that programmers can\nachieve effects',
      'invoicesample.pdf': 'Watermelon $1.69 3 $5.07',
      'magic.pdf': 'Prince is a computer program that converts XML and HTML into PDF.',
      'pdf20-utf8-test.pdf': 'Some paragraph text.',
      'somatosensory.pdf': 'Our somatosensory system consists of sensors in the skin',
    };
    for (const name of names) {
      const result = run('pdf.to-text', [fileOf('pdf', name, 'pdf')]);
      if (!phrases[name]) {
        // Its only text is in an annotation, which isn't part of the page's content.
        await expect(result, name).rejects.toThrow('has no text to extract');
        continue;
      }
      const { outputs } = await result;
      expect(await outputs[0]!.blob.text(), name).toContain(phrases[name]);
    }
  });

  it('treats a text note that mentions a PDF header as text', async () => {
    const note = new Blob(['Notes\n%PDF-1.7 is the header of a PDF file.\nNothing else here.\n']);
    expect(await detectKind(note, 'notes.txt')).toBe('text');
  });
});

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

/** Sheet name → [rows, columns] (the widest row). */
const XLSX_SHEETS: Record<string, Record<string, [number, number]>> = {
  'adult.xlsx': { Worksheet: [32562, 15] },
  'bloated-workbook.xlsx': { Orders: [121, 11] },
  'contacts.xlsx': { Contacts: [25, 10] },
  'customer-lists.xlsx': { Customers: [31, 2] },
  'employees.xlsx': { Employees: [61, 10], Departments: [8, 6], About: [6, 2] },
  'event-schedule.xlsx': { Events: [13, 7] },
  'formatted-report.xlsx': { 'Q3 Report': [11, 7] },
  'hidden-frozen.xlsx': { Headcount: [7, 7] },
  'inventory.xlsx': { Inventory: [41, 10], About: [0, 0] },
  'merged-formats.xlsx': { Sales: [8, 5] },
  'messy-data.xlsx': { Contacts: [12, 4] },
  'monthly-sales-by-region.xlsx': { Revenue: [5, 13] },
  'numbers-stored-as-text.xlsx': { Invoices: [17, 8] },
  'protected-sample.xlsx': { Summary: [9, 4], Transactions: [16, 4] },
  'sales-orders.xlsx': { Orders: [251, 11], About: [0, 0] },
  'sample-budget-v2.xlsx': { Summary: [0, 0], Transactions: [17, 4] },
  'sample-budget.xlsx': { Summary: [9, 4], Transactions: [16, 4] },
  'workbook-protected.xlsx': { Summary: [9, 4], Transactions: [16, 4] },
};

// Parsed once per file: the 32,000-row workbook takes seconds, and several tests look at each file.
const parsed = new Map<string, ReturnType<typeof readWorkbook>>();
const read = (name: string) => parsed.get(name) ?? parsed.set(name, readWorkbook(bytesOf('xlsx', name))).get(name)!;
const sheet = (name: string, sheetName: string) => read(name).sheets.find((s) => s.name === sheetName)!;

describe('corpus: Excel', () => {
  const names = list('xlsx', '.xlsx');
  it('has the expected files', () => expect(names).toEqual(Object.keys(XLSX_SHEETS).sort()));

  it.each(names)('%s is detected as Excel and reads with the expected sheets', { timeout: 60_000 }, async (name) => {
    expect(await detectKind(fileOf('xlsx', name, 'unknown').blob, name)).toBe('xlsx');
    const { sheets } = read(name);
    const expected = XLSX_SHEETS[name]!;
    expect(sheets.map((s) => s.name)).toEqual(Object.keys(expected));
    for (const s of sheets) {
      const [rows, cols] = expected[s.name]!;
      if (rows === 0) continue; // checked for existence only
      expect([s.rows.length, Math.max(...s.rows.map((r) => r.length))], s.name).toEqual([rows, cols]);
    }
  });

  it('keeps dates, times, IDs, ZIP codes and prices as Excel shows them', () => {
    expect(sheet('event-schedule.xlsx', 'Events').rows[1]!.slice(0, 6)).toEqual(['Q4 Sales Kickoff', '2026-11-02', '09:00:00', '2026-11-02', '11:30:00', 'Chicago HQ, Room 4B']);
    const invoices = sheet('numbers-stored-as-text.xlsx', 'Invoices').rows;
    expect(invoices[1]).toEqual(['INV-2041', 'Bluebird Logistics', '09/02/2026', '$1,250.00', ' 12', '5%', '1,187.50', '60607']);
    expect(invoices[3]![7]).toBe('04101');
    expect(sheet('employees.xlsx', 'Employees').rows[1]).toEqual(['E1001', 'Robert', 'Wright', 'robert.wright@example.com', 'Engineering', 'Director of Engineering', 'Austin, TX', '2025-03-20', 212000, 'Full-time']);
    expect(sheet('protected-sample.xlsx', 'Transactions').rows[1]).toEqual(['2026-07-01', 'Rent payment', 'Housing', -1800]);
    expect(sheet('hidden-frozen.xlsx', 'Headcount').rows[1]).toEqual(['Platform', 'A. Okafor', 'review with finance', 128400, -4200, 131900, 256100]);
    expect(sheet('adult.xlsx', 'Worksheet').rows[1]).toEqual([90, '?', 77053, 'HS-grad', 9, 'Widowed', '?', 'Not-in-family', 'White', 'Female', 0, 4356, 40, 'United-States', '<=50K']);
  });

  it('shows merged ranges as Excel does and says what was left out', () => {
    const { sheets, warnings } = read('merged-formats.xlsx');
    expect(sheets[0]!.rows.slice(0, 4)).toEqual([
      ['Q3 2026 Regional Sales Report', null, null, null, null],
      ['Region', 'Quarter', null, null, 'Share'],
      [null, 'Jul', 'Aug', 'Sep', null],
      ['North', 41250.5, 39840, 44120.75, 0.342],
    ]);
    expect(warnings).toContainEqual(expect.stringMatching(/1 value hidden under merged cells/));
    expect(read('employees.xlsx').warnings.filter((w) => /merged/.test(w))).toEqual([]);
  });

  it('reads a 32,000-row workbook in reasonable time', { timeout: 60_000 }, () => {
    const started = performance.now();
    readWorkbook(bytesOf('xlsx', 'adult.xlsx'));
    expect(performance.now() - started).toBeLessThan(20_000);
  });

  it.each(names.filter((n) => n !== 'adult.xlsx'))('%s survives a round trip through our writer', (name) => {
    const { sheets } = read(name);
    const { bytes } = writeWorkbook(sheets.map((s) => ({ name: s.name, rows: s.rows, header: false })));
    const again = readWorkbook(bytes).sheets;
    // Dates and times come back as the same text; everything else must be identical.
    expect(again.map((s) => s.name)).toEqual(sheets.map((s) => s.name));
    again.forEach((s, i) => expect(trim(s.rows)).toEqual(trim(sheets[i]!.rows)));
  });

  it('converts every workbook to CSV and JSON', async () => {
    for (const name of names.filter((n) => n !== 'adult.xlsx')) {
      for (const to of ['csv', 'json']) {
        const { outputs } = await run('data.convert', [fileOf('xlsx', name, 'xlsx')], { to });
        expect(outputs[0]!.blob.size, `${name} → ${to}`).toBeGreaterThan(0);
      }
    }
  });

  // Independent check: openpyxl must see the same value in every cell (it is
  // installed in CI, where REQUIRE_OPENPYXL=1 makes this mandatory).
  const python = (() => {
    try {
      execFileSync('python3', ['-I', '-c', 'import openpyxl'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();
  it('has openpyxl available when the cross-check is required', () => {
    if (process.env.REQUIRE_OPENPYXL === '1') expect(python, 'openpyxl must be importable with python3 -I').toBe(true);
  });
  it.skipIf(!python).each(names)('%s matches openpyxl cell for cell', { timeout: 120_000 }, (name) => {
    const script = `
import datetime, json, sys, openpyxl
wb = openpyxl.load_workbook(sys.argv[1], data_only=True)
def cell(v):
    if isinstance(v, datetime.datetime): return {"dt": v.isoformat()}
    if isinstance(v, datetime.date): return {"dt": v.isoformat()}
    if isinstance(v, datetime.time): return {"dt": v.isoformat()}
    if isinstance(v, datetime.timedelta): return {"td": v.total_seconds()}
    return v
print(json.dumps({ws.title: [[cell(c.value) for c in row] for row in ws.iter_rows()] for ws in wb.worksheets}))
`;
    const path = fileURLToPath(new URL(name, dir('xlsx')));
    const theirs = JSON.parse(execFileSync('python3', ['-I', '-c', script, path], { maxBuffer: 256 * 1024 * 1024 }).toString()) as Record<string, unknown[][]>;
    for (const s of read(name).sheets) {
      const expected = trim(theirs[s.name]!.map((r) => r.map(fromPython)));
      expect(trim(s.rows.map((r) => r.map((c) => (typeof c === 'string' ? normaliseDate(c) : c)))), s.name).toEqual(expected);
    }
  });
});

/** Drop trailing empty cells and rows, which readers report differently. */
function trim(rows: Cell[][]): Cell[][] {
  const out = rows.map((r) => {
    const row = [...r];
    while (row.length && (row[row.length - 1] === null || row[row.length - 1] === '')) row.pop();
    return row;
  });
  while (out.length && out[out.length - 1]!.length === 0) out.pop();
  return out;
}

/** Our date text and openpyxl's ISO text in one form: "2026-11-02T00:00:00" is "2026-11-02". */
const normaliseDate = (s: string) => s.replace(/^(\d{4}-\d\d-\d\d)T00:00:00$/, '$1');
function fromPython(v: unknown): Cell {
  if (v && typeof v === 'object' && 'dt' in v) return normaliseDate(String((v as { dt: string }).dt));
  if (v && typeof v === 'object' && 'td' in v) throw new Error('unexpected duration cell');
  // Excel keeps 15 significant digits (34.65999999999997 is shown and used as 34.66), and so do we.
  if (typeof v === 'number' && !Number.isInteger(v)) return Number(v.toPrecision(15));
  return v as Cell;
}

// ---------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------

/** Every photo's size, from its header slice (test/corpus/photos/headers). */
const PHOTO_SIZES: Record<string, [number, number]> = {
  'alvan-nee-MPrSpGwq9JY-unsplash': [3191, 4786],
  'anne-laure-p-PcAhiLRDluY-unsplash': [5923, 3948],
  'clara-dickieson-EbM3WcdW2ck-unsplash': [3448, 4592],
  'fabio-sasso-vQjAdVIlteM-unsplash': [5969, 3979],
  'haiane-madoian-PJKwdIztM44-unsplash': [7008, 4672],
  'handy-wicaksono--c6fD6meQzU-unsplash': [4289, 2859],
  'karsten-winegeart-LI9UJ75G84w-unsplash': [6796, 4531],
  'pang-yuhao-Jhip6BGGczQ-unsplash': [4672, 7008],
  'philip-oroni-pwQMln1kuLI-unsplash': [4500, 3000],
  'sammy-swae-6xrqZnPwo5I-unsplash': [2723, 4086],
  'scott-lord-OHCl_XMUcZ4-unsplash': [4732, 2520],
  'set-sj-drURnfxld9U-unsplash': [3170, 4755],
  'takashi-sakamoto-0x5YE8AD1jQ-unsplash': [3009, 4514],
};

describe('corpus: photos', () => {
  const heads = list('photos/headers', '.jpg-head');
  const full = list('photos', '.jpg');

  it('has a header for every photo', () => expect(heads.map((n) => n.replace('.jpg-head', ''))).toEqual(Object.keys(PHOTO_SIZES).sort()));

  it.each(heads)('%s: size and colour profile come from the header', async (name) => {
    const bytes = bytesOf('photos/headers', name);
    expect(await detectKind(new Blob([bytes as Uint8Array<ArrayBuffer>]), name)).toBe('jpeg');
    const size = readImageSize(bytes)!;
    expect([size.width, size.height]).toEqual(PHOTO_SIZES[name.replace('.jpg-head', '')]);
    const meta = extractMetadata(bytes);
    expect(meta.icc.length).toBeGreaterThan(0);
    expect(meta.exif).toBeUndefined();
    // Progressive (SOF2), as photos from the web usually are.
    expect(readSegments(bytes).some((s) => s.marker === 0xc2)).toBe(true);
  });

  it.each(full)('%s: removing metadata leaves a photo without any untouched', async (name) => {
    const bytes = bytesOf('photos', name);
    expect(stripJpeg(bytes, { keepOrientation: true, keepColorProfile: true }).removed).toEqual([]);
    const { outputs, warnings } = await run('image.strip-metadata', [fileOf('photos', name, 'jpeg')]);
    expect(new Uint8Array(await outputs[0]!.blob.arrayBuffer())).toEqual(bytes);
    expect(warnings).toEqual(['Some images had no metadata to remove and are unchanged.']);
    // Dropping the colour profile is the one change there is to make.
    const stripped = stripJpeg(bytes, { keepOrientation: true, keepColorProfile: false });
    expect(stripped.removed.length).toBeGreaterThan(0);
    expect(extractMetadata(stripped.bytes).icc).toEqual([]);
    expect(stripped.bytes.length).toBeLessThan(bytes.length);
  });

  it('warns before resizing a batch of full-size photos on an iPhone', () => {
    const inputs: InputInfo[] = Object.entries(PHOTO_SIZES).map(([name, [w, h]]) => ({ name, kind: 'jpeg', size: 4_000_000, width: w, height: h, pixels: w * h }));
    const steps = [{ opId: 'image.resize', params: defaultParams(registry.require('image.resize').params) }];
    const iphone = assess(registry, steps, inputs, deviceBudget({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }), 4);
    expect(iphone.level).toBe('high');
    // Photos over Safari's 16-megapixel canvas limit are named; smaller ones are not.
    const tooBig = inputs.filter((i) => i.pixels! > 16_777_216).map((i) => i.name);
    expect(tooBig.length).toBeGreaterThan(3);
    expect(iphone.canvasTooLarge.map((i) => i.name).sort()).toEqual(tooBig.sort());
    const desktop = assess(registry, steps, inputs, deviceBudget({ deviceMemory: 8 }), 4);
    expect(desktop.canvasTooLarge).toEqual([]);
    expect(desktop.concurrency).toBeLessThanOrEqual(4);
  });
});

// ---------------------------------------------------------------------------
// Camera photos (EXIF)
// ---------------------------------------------------------------------------

/** Make, model, date taken, byte order, and extra blocks each camera writes. */
const CAMERAS: Record<string, { make?: string; model?: string; taken?: string; order?: 'II' | 'MM'; size: [number, number]; extra?: string[] }> = {
  'canon-ixus.jpg': { make: 'Canon', model: 'Canon DIGITAL IXUS', taken: '2001:06:09 15:17:32', order: 'II', size: [640, 480] },
  'fujifilm-dx10.jpg': { make: 'FUJIFILM', model: 'DX-10', taken: '2001:04:12 20:33:14', order: 'II', size: [1024, 768] },
  'fujifilm-finepix40i.jpg': { make: 'FUJIFILM', model: 'FinePix40i', taken: '2000:08:04 18:22:57', order: 'MM', size: [600, 450] },
  'fujifilm-mx1700.jpg': { make: 'FUJIFILM', model: 'MX-1700ZOOM', taken: '2000:09:02 14:30:10', order: 'II', size: [640, 480] },
  'kodak-dc210.jpg': { make: 'Eastman Kodak Company', model: 'DC210 Zoom (V05.00)', taken: '2000:10:26 16:46:51', order: 'MM', size: [640, 480], extra: ['comments'] },
  'kodak-dc240.jpg': { make: 'EASTMAN KODAK COMPANY', model: 'KODAK DC240 ZOOM DIGITAL CAMERA', taken: '1999:05:25 21:00:09', order: 'MM', size: [640, 480], extra: ['other application data'] },
  'nikon-e950.jpg': { make: 'NIKON', model: 'E950', taken: '2001:04:06 11:51:40', order: 'II', size: [800, 600], extra: ['IPTC/Photoshop data'] },
  'olympus-c960.jpg': { make: 'OLYMPUS OPTICAL CO.,LTD', model: 'C960Z,D460Z', taken: '2000:11:07 10:41:43', order: 'II', size: [640, 480] },
  'olympus-d320l.jpg': { size: [640, 480], extra: ['other application data'] }, // no EXIF; a JFXX thumbnail instead
  'ricoh-rdc5300.jpg': { make: 'RICOH', model: 'RDC-5300', taken: '2000:05:31 21:50:40', order: 'MM', size: [896, 600] },
  'sanyo-vpcg250.jpg': { make: 'SANYO Electric Co.,Ltd.', model: 'SR6', taken: '1998:01:01 00:00:00', order: 'II', size: [640, 480] },
  'sanyo-vpcsx550.jpg': { make: 'SANYO Electric Co.,Ltd.', model: 'SX113', taken: '2000:11:18 21:14:19', order: 'II', size: [640, 480], extra: ['comments'] },
  'sony-cybershot.jpg': { make: 'SONY', model: 'CYBERSHOT', taken: '2000:09:30 10:59:45', order: 'II', size: [640, 480] },
};

/** Bytes after the header segments: the compressed picture itself. (An EXIF thumbnail has its own start-of-scan, so don't search for one.) */
function scanData(jpeg: Uint8Array): Uint8Array {
  return jpeg.subarray(2 + readSegments(jpeg).reduce((n, s) => n + s.bytes.length, 0));
}

describe('corpus: camera photos', () => {
  const names = list('camera', '.jpg');
  it('has the expected files', () => expect(names).toEqual(Object.keys(CAMERAS).sort()));

  it.each(names)('%s: reads camera, date and size, in either byte order', async (name) => {
    const bytes = bytesOf('camera', name);
    const want = CAMERAS[name]!;
    expect(await detectKind(new Blob([bytes as Uint8Array<ArrayBuffer>]), name)).toBe('jpeg');
    const size = readImageSize(bytes)!;
    expect([size.width, size.height]).toEqual(want.size);
    const exif = readSegments(bytes).find(isExif);
    if (!want.make) return expect(exif).toBeUndefined();
    expect(String.fromCharCode(exif!.bytes[10]!, exif!.bytes[11]!)).toBe(want.order);
    expect(readExifSummary(exif!.bytes)).toMatchObject({ make: want.make, model: want.model, taken: want.taken, orientation: 1, hasGps: false });
    const { outputs } = await run('file.info', [fileOf('camera', name, 'jpeg')], { format: 'json' });
    expect(JSON.parse(await outputs[0]!.blob.text())[0]).toMatchObject({ width: want.size[0], height: want.size[1], camera: `${want.make} ${want.model}`, taken: want.taken, gps_location: false });
  });

  it.each(names)('%s: removing metadata takes out camera data, thumbnails and comments and keeps the picture bit for bit', async (name) => {
    const bytes = bytesOf('camera', name);
    const want = CAMERAS[name]!;
    const { outputs, warnings } = await run('image.strip-metadata', [fileOf('camera', name, 'jpeg')]);
    const out = new Uint8Array(await outputs[0]!.blob.arrayBuffer());
    expect(warnings).toEqual(expect.arrayContaining([...(want.make ? ['Removed camera details.', 'Removed date taken.'] : []), 'Removed embedded thumbnail.', ...(want.extra ?? []).map((e) => `Removed ${e}.`)]));
    // Orientation is 1 ("upright") in all of these, so no EXIF needs to be kept at all.
    expect(readSegments(out).map((s) => s.marker).filter((m) => m >= 0xe1 && m <= 0xef && m !== 0xee)).toEqual([]);
    expect(readSegments(out).filter((s) => s.marker === 0xfe)).toEqual([]);
    expect(Buffer.from(scanData(out)).equals(Buffer.from(scanData(bytes)))).toBe(true);
    expect(out.length).toBeLessThan(bytes.length);
    // A second pass finds nothing left.
    expect(stripJpeg(out, { keepOrientation: true, keepColorProfile: true }).removed).toEqual([]);
  });

  it.each(names.filter((n) => CAMERAS[n]!.make))('%s: metadata carried into an edited copy keeps the camera but not the old thumbnail', (name) => {
    const bytes = bytesOf('camera', name);
    const original = readSegments(bytes).find(isExif)!.bytes;
    expect(hasExifThumbnail(original)).toBe(true);
    const carried = extractMetadata(bytes).exif!;
    expect(hasExifThumbnail(carried)).toBe(false);
    expect(readExifSummary(carried)).toEqual(readExifSummary(original));
    // Nothing moved: every byte that changed was blanked (the thumbnail and its directory), and there were thousands.
    let blanked = 0;
    for (let i = 0; i < original.length; i++) {
      if (carried[i] === original[i]) continue;
      expect(carried[i], `byte ${i}`).toBe(0);
      blanked++;
    }
    expect(blanked).toBeGreaterThan(1000);
  });
});
