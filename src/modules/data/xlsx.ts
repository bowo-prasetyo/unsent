/**
 * Minimal, dependency-light XLSX (Office Open XML spreadsheet) reader and
 * writer, built on fflate and fast-xml-parser, which the app already ships.
 *
 * Why not a library: SheetJS on npm is frozen at 0.18.5 with published
 * vulnerabilities, and ExcelJS is ~20 MB and unmaintained. Reading values and
 * writing clean tables is a well-bounded subset of the format.
 *
 * Reads: every sheet's cell values (shared and inline strings, numbers,
 * booleans, errors, cached formula results), sheet names and visibility, and
 * dates (from number formats, honouring the 1904 date system).
 * Writes: one or more sheets of values, with an optional bold, frozen,
 * filterable header row and sensible column widths. Strings are always stored
 * as text, so "00123" and "=cmd()" stay literal text in Excel.
 */
import { tm, tmn } from '../../i18n/messages';
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import { readZipDirectory } from '../archive/zipReader';

export type Cell = string | number | boolean | null;

export interface Sheet {
  name: string;
  hidden: boolean;
  rows: Cell[][];
}

export interface ReadResult {
  sheets: Sheet[];
  warnings: string[];
}

export class XlsxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XlsxError';
  }
}

/** Excel's own limits. */
export const MAX_ROWS = 1_048_576;
export const MAX_COLS = 16_384;
export const MAX_CELL_CHARS = 32_767;
/** Workbooks are held in memory; refuse ones that would expand past this. */
const MAX_UNCOMPRESSED = 1024 ** 3;

// ---------------------------------------------------------------------------
// Cell references
// ---------------------------------------------------------------------------

/** 0 → "A", 25 → "Z", 26 → "AA". */
export function columnName(index: number): string {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    name = String.fromCharCode(65 + r) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** "B3" → { col: 1, row: 2 } (zero-based). */
export function parseRef(ref: string): { col: number; row: number } | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)$/.exec(ref);
  if (!m) return null;
  let col = 0;
  for (const ch of m[1]!) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) - 1 };
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 57, 58]);
const BUILTIN_TIME_FORMATS = new Set([18, 19, 20, 21, 32, 33, 45, 46, 47, 55, 56]);

export interface DateStyle {
  date: boolean;
  time: boolean;
}

/** Classify a number format code: does it show a date, a time, or neither? */
export function classifyFormat(code: string): DateStyle | null {
  // Drop quoted literals, escaped characters and [colour]/[$-locale] sections, keeping [h]/[mm]/[ss].
  const cleaned = code
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[(?![hms]+\])[^\]]*\]/gi, '')
    .split(';')[0]!;
  const date = /[dy]/i.test(cleaned) || (/m/i.test(cleaned) && !/[hs]/i.test(cleaned));
  const time = /[hs]/i.test(cleaned);
  return date || time ? { date, time } : null;
}

function builtinStyle(numFmtId: number): DateStyle | null {
  if (BUILTIN_DATE_FORMATS.has(numFmtId)) return { date: true, time: numFmtId === 22 };
  if (BUILTIN_TIME_FORMATS.has(numFmtId)) return { date: false, time: true };
  return null;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/**
 * Excel serial number → ISO 8601 text. Serials count days from 1899-12-30
 * (or 1904-01-01); Excel's fictional 1900-02-29 means serials below 61 are
 * one day off, which is corrected here.
 */
export function serialToIso(serial: number, style: DateStyle, date1904: boolean): string {
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : serial < 61 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const ms = Math.round(serial * 86_400_000);
  const d = new Date(epoch + ms);
  const datePart = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const timePart = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  if (style.time && !style.date) return timePart;
  if (style.date && !style.time) return Number.isInteger(serial) ? datePart : `${datePart}T${timePart}`;
  return `${datePart}T${timePart}`;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const ARRAYS = new Set(['sheet', 'row', 'c', 'si', 'r', 'Relationship', 'xf', 'numFmt', 'Override', 'Default', 'mergeCell']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: true,
  // Needed for numeric character references such as &#235; (named HTML entities never occur in valid XLSX).
  htmlEntities: true,
  isArray: (name) => ARRAYS.has(name),
});

type Node = Record<string, unknown>;
const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** Text content of a <t>-like node, whether plain or with attributes (xml:space). */
function text(node: unknown): string {
  if (node === undefined || node === null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (typeof node === 'object' && '#text' in (node as Node)) return String((node as Node)['#text']);
  return '';
}

/** Plain or rich text (<si><t/></si> or <si><r><t/></r>…</si>); phonetic runs are ignored. */
function stringItem(si: Node): string {
  if (si.t !== undefined) return text(si.t);
  return asArray(si.r as Node[]).map((r) => text(r.t)).join('');
}

function resolvePath(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

function relsPath(part: string): string {
  const slash = part.lastIndexOf('/');
  return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
}

export function readWorkbook(bytes: Uint8Array): ReadResult {
  // Check sizes from the central directory before inflating anything.
  let entries;
  try {
    entries = readZipDirectory(bytes).entries;
  } catch (err) {
    throw new XlsxError(tm('tools.code.xlsx.validExcelFile', 'Not a valid Excel file: {{problem}}', { problem: err instanceof Error ? err.message : String(err) }));
  }
  if (entries.some((e) => e.encrypted)) throw new XlsxError(tm('tools.code.xlsx.passwordProtectedWorkbooks', 'Password-protected workbooks are not supported.'));
  if (entries.reduce((n, e) => n + e.size, 0) > MAX_UNCOMPRESSED) throw new XlsxError(tm('tools.code.xlsx.workbookTooLarge', 'This workbook is too large to open in the browser.'));

  const wanted = (name: string) => name.endsWith('.xml') || name.endsWith('.rels');
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => wanted(f.name) });
  } catch (err) {
    throw new XlsxError(tm('tools.code.xlsx.workbookCouldUnpacked', 'The workbook could not be unpacked: {{problem}}', { problem: err instanceof Error ? err.message : String(err) }));
  }
  const decoder = new TextDecoder();
  const xml = (path: string): Node | null => {
    const data = files[path];
    if (!data) return null;
    const source = decoder.decode(data);
    // No legitimate spreadsheet part has a DTD; refusing them rules out entity-expansion attacks.
    if (/<!DOCTYPE/i.test(source)) throw new XlsxError(tm('tools.code.xlsx.workbookContainsDocument', 'This workbook contains a document type declaration, which is not allowed.'));
    return parser.parse(source) as Node;
  };

  // Locate the workbook through the package relationships (usually xl/workbook.xml).
  const rootRels = asArray((xml('_rels/.rels')?.Relationships as Node | undefined)?.Relationship as Node[] | undefined);
  const officeDoc = rootRels.find((r) => String(r['@Type']).endsWith('/officeDocument'));
  const workbookPath = officeDoc ? resolvePath('', String(officeDoc['@Target'])) : 'xl/workbook.xml';
  const workbook = xml(workbookPath)?.workbook as Node | undefined;
  if (!workbook) throw new XlsxError(tm('tools.code.xlsx.excelWorkbookWorkbook', 'Not an Excel workbook (no workbook part found).'));

  const date1904 = ['1', 'true'].includes(String((workbook.workbookPr as Node | undefined)?.['@date1904'] ?? ''));
  const wbRels = asArray((xml(relsPath(workbookPath))?.Relationships as Node | undefined)?.Relationship as Node[] | undefined);
  const target = (type: string) => wbRels.find((r) => String(r['@Type']).endsWith(type));
  const byId = new Map(wbRels.map((r) => [String(r['@Id']), String(r['@Target'])]));

  const sstRel = target('/sharedStrings');
  const sst = sstRel ? xml(resolvePath(workbookPath, String(sstRel['@Target']))) : null;
  const shared = asArray(((sst?.sst as Node | undefined)?.si as Node[]) ?? []).map(stringItem);

  // Styles: which cell formats display dates or times.
  const stylesRel = target('/styles');
  const styles = stylesRel ? ((xml(resolvePath(workbookPath, String(stylesRel['@Target'])))?.styleSheet as Node | undefined) ?? null) : null;
  const customFormats = new Map(
    asArray((styles?.numFmts as Node | undefined)?.numFmt as Node[] | undefined).map((f) => [Number(f['@numFmtId']), String(f['@formatCode'])]),
  );
  const xfStyles: (DateStyle | null)[] = asArray((styles?.cellXfs as Node | undefined)?.xf as Node[] | undefined).map((xf) => {
    const id = Number(xf['@numFmtId'] ?? 0);
    const custom = customFormats.get(id);
    return custom !== undefined ? classifyFormat(custom) : builtinStyle(id);
  });

  let missingResults = 0;
  let errors = 0;
  let hiddenByMerge = 0;
  const sheets: Sheet[] = [];
  for (const s of asArray((workbook.sheets as Node | undefined)?.sheet as Node[] | undefined)) {
    const name = String(s['@name']);
    const hidden = s['@state'] === 'hidden' || s['@state'] === 'veryHidden';
    const relTarget = byId.get(String(s['@id'] ?? s['@r:id'] ?? ''));
    if (!relTarget) continue;
    const ws = xml(resolvePath(workbookPath, relTarget))?.worksheet as Node | undefined;
    if (!ws) continue; // chart sheets and dialog sheets have no worksheet part
    const rows: Cell[][] = [];
    let nextRow = 0;
    for (const row of asArray((ws.sheetData as Node | undefined)?.row as Node[] | undefined)) {
      const r = row['@r'] ? Number(row['@r']) - 1 : nextRow;
      nextRow = r + 1;
      if (r >= MAX_ROWS) break;
      const cells: Cell[] = [];
      let nextCol = 0;
      for (const c of asArray(row.c as Node[] | undefined)) {
        const ref = c['@r'] ? parseRef(String(c['@r'])) : null;
        const col = ref ? ref.col : nextCol;
        nextCol = col + 1;
        if (col >= MAX_COLS) continue;
        const type = String(c['@t'] ?? 'n');
        const raw = c.v === undefined ? undefined : text(c.v);
        let value: Cell = null;
        if (type === 'inlineStr') value = stringItem((c.is as Node) ?? {});
        else if (raw === undefined || raw === '') {
          if (c.f !== undefined) missingResults++;
        } else if (type === 's') value = shared[Number(raw)] ?? '';
        else if (type === 'b') value = raw === '1' || raw === 'true';
        else if (type === 'str' || type === 'd') value = raw;
        else if (type === 'e') {
          value = raw;
          errors++;
        } else {
          const n = Number(raw);
          // Excel keeps 15 significant digits; 0.1+0.2 is shown (and meant) as 0.3.
          const num = Number.isFinite(n) ? Number(n.toPrecision(15)) : NaN;
          const style = xfStyles[Number(c['@s'] ?? 0)] ?? null;
          value = Number.isNaN(num) ? raw : style ? serialToIso(num, style, date1904) : num;
        }
        cells[col] = value;
      }
      rows[r] = Array.from({ length: cells.length }, (_, i) => cells[i] ?? null);
    }
    // Merged ranges: Excel shows only the top-left cell. Values some tools leave under the rest
    // of the range are invisible in Excel, so they are left out too (and counted).
    for (const m of asArray((ws.mergeCells as Node | undefined)?.mergeCell as Node[] | undefined)) {
      const [from, to] = String(m['@ref'] ?? '').split(':').map(parseRef);
      if (!from || !to) continue;
      for (let r = from.row; r <= Math.min(to.row, rows.length - 1); r++) {
        const row = rows[r];
        if (!row) continue;
        for (let c = from.col; c <= Math.min(to.col, row.length - 1); c++) {
          if (r === from.row && c === from.col) continue;
          if (row[c] !== null && row[c] !== undefined && row[c] !== '') hiddenByMerge++;
          row[c] = null;
        }
      }
    }
    sheets.push({ name, hidden, rows: trim(Array.from({ length: rows.length }, (_, i) => rows[i] ?? [])) });
  }
  if (sheets.length === 0) throw new XlsxError(tm('tools.code.xlsx.workbookHasWorksheets', 'This workbook has no worksheets.'));

  const warnings: string[] = [];
  if (missingResults) warnings.push(tmn('tools.code.xlsx.missingResults', '{{count}} formula cell had no saved result (the file was not recalculated before saving) and is empty.', '{{count}} formula cells had no saved result (the file was not recalculated before saving) and are empty.', missingResults));
  if (errors) warnings.push(tmn('tools.code.xlsx.errors', '{{count}} cell contains an Excel error such as #N/A or #DIV/0!; it is kept as text.', '{{count}} cells contain Excel errors such as #N/A or #DIV/0!; they are kept as text.', errors));
  if (hiddenByMerge) warnings.push(tmn('tools.code.xlsx.hiddenByMerge', '{{count}} value hidden under merged cells was left out, as Excel shows only the first cell of a merged range.', '{{count}} values hidden under merged cells were left out, as Excel shows only the first cell of a merged range.', hiddenByMerge));
  return { sheets, warnings };
}

/** Drop trailing empty rows and columns (sheets often declare a larger used range). */
function trim(rows: Cell[][]): Cell[][] {
  const isEmpty = (v: Cell) => v === null || v === '';
  let lastRow = rows.length - 1;
  while (lastRow >= 0 && rows[lastRow]!.every(isEmpty)) lastRow--;
  const kept = rows.slice(0, lastRow + 1);
  const width = Math.max(0, ...kept.map((r) => {
    let w = r.length;
    while (w > 0 && isEmpty(r[w - 1]!)) w--;
    return w;
  }));
  return kept.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? null));
}

/** Pick a sheet by name (case-insensitive) or 1-based number; default: the first visible sheet. */
export function pickSheet(sheets: Sheet[], selector: string): Sheet {
  const s = selector.trim();
  if (!s) return sheets.find((x) => !x.hidden) ?? sheets[0]!;
  if (/^\d+$/.test(s)) {
    const sheet = sheets[Number(s) - 1];
    if (sheet) return sheet;
  }
  const sheet = sheets.find((x) => x.name.toLowerCase() === s.toLowerCase());
  if (!sheet) throw new XlsxError(tm('tools.code.xlsx.noSheetNamed', 'No sheet named "{{name}}". Sheets: {{sheets}}', { name: s, sheets: sheets.map((x) => x.name).join(', ') }));
  return sheet;
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

export interface SheetInput {
  name: string;
  rows: Cell[][];
  /** Style the first row as a header: bold, frozen and with filter buttons. */
  header: boolean;
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Excel sheet names: 1–31 characters, none of []:*?/\, not starting or ending with ', unique ignoring case. */
export function sheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw, i) => {
    let base = raw.replace(/[[\]:*?/\\]/g, '_').replace(/^'+|'+$/g, '').trim() || `Sheet${i + 1}`;
    if (base.toLowerCase() === 'history') base = `${base}_`;
    base = base.slice(0, 31);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      const suffix = ` (${n})`;
      name = base.slice(0, 31 - suffix.length) + suffix;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

function cellXml(value: Cell, ref: string, style: number, report: { cleaned: boolean; truncated: boolean }): string {
  const s = style ? ` s="${style}"` : '';
  if (value === null || value === '') return '';
  if (typeof value === 'boolean') return `<c r="${ref}" t="b"${s}><v>${value ? 1 : 0}</v></c>`;
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"${s}><v>${value}</v></c>`;
  let str = String(value);
  if (INVALID_XML_CHARS.test(str)) {
    report.cleaned = true;
    str = str.replace(INVALID_XML_CHARS, '');
  }
  if (str.length > MAX_CELL_CHARS) {
    report.truncated = true;
    str = str.slice(0, MAX_CELL_CHARS);
  }
  const space = /^\s|\s$|\n/.test(str) ? ' xml:space="preserve"' : '';
  // Inline strings are always text: "00123" keeps its zeros, "=SUM()" is not a formula.
  return `<c r="${ref}" t="inlineStr"${s}><is><t${space}>${escapeXml(str)}</t></is></c>`;
}

function sheetXml(sheet: SheetInput, report: { cleaned: boolean; truncated: boolean }): string {
  const rows = sheet.rows;
  if (rows.length > MAX_ROWS) throw new XlsxError(tm('tools.code.xlsx.tooManyRows', '"{{name}}" has {{rows}} rows; Excel allows at most {{max}}.', { name: sheet.name, rows: rows.length, max: MAX_ROWS }));
  const width = Math.max(0, ...rows.map((r) => r.length));
  if (width > MAX_COLS) throw new XlsxError(tm('tools.code.xlsx.tooManyColumns', '"{{name}}" has {{width}} columns; Excel allows at most {{max}}.', { name: sheet.name, width, max: MAX_COLS }));

  // Column widths from content (in characters), sampled from the first 1,000 rows.
  const widths = Array.from({ length: width }, (_, c) =>
    Math.min(60, Math.max(8, ...rows.slice(0, 1000).map((r) => (r[c] === null || r[c] === undefined ? 0 : String(r[c]).length + 2)))),
  );
  const header = sheet.header && rows.length > 0;
  const body = rows
    .map((row, r) => {
      const cells = row.map((v, c) => cellXml(v, `${columnName(c)}${r + 1}`, header && r === 0 ? 1 : 0, report)).join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');
  const views = header
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const cols = width ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  const filter = header && width && rows.length > 1 ? `<autoFilter ref="A1:${columnName(width - 1)}${rows.length}"/>` : '';
  return (
    `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `${views}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${body}</sheetData>${filter}</worksheet>`
  );
}

export interface WriteResult {
  bytes: Uint8Array;
  warnings: string[];
}

export function writeWorkbook(input: SheetInput[]): WriteResult {
  if (input.length === 0) throw new XlsxError(tm('tools.code.xlsx.nothingWrite', 'Nothing to write.'));
  const names = sheetNames(input.map((s) => s.name));
  const report = { cleaned: false, truncated: false };
  const sheets = input.map((s, i) => ({ ...s, name: names[i]! }));

  const files: Record<string, Uint8Array> = {};
  const put = (path: string, content: string) => {
    files[path] = strToU8(content);
  };
  // [Content_Types].xml first: some readers sniff it.
  put(
    '[Content_Types].xml',
    `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
      '</Types>',
  );
  put(
    '_rels/.rels',
    `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
      '</Relationships>',
  );
  put(
    'docProps/app.xml',
    `${XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Unsent</Application></Properties>`,
  );
  put(
    'xl/workbook.xml',
    `${XML_HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<bookViews><workbookView/></bookViews><sheets>${sheets
        .map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join('')}</sheets></workbook>`,
  );
  put(
    'xl/_rels/workbook.xml.rels',
    `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      '</Relationships>',
  );
  // Style 0: default. Style 1: bold header.
  put(
    'xl/styles.xml',
    `${XML_HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>',
  );
  sheets.forEach((s, i) => put(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s, report)));

  const warnings: string[] = [];
  if (names.some((n, i) => n !== input[i]!.name)) warnings.push(tm('tools.code.xlsx.sheetNames', 'Some sheet names were adjusted to fit Excel’s rules (31 characters, no []:*?/\\, unique).'));
  if (report.cleaned) warnings.push(tm('tools.code.xlsx.controlCharacters', 'Invisible control characters that Excel cannot store were removed.'));
  if (report.truncated) warnings.push(tm('tools.code.xlsx.truncated', 'Some cells were longer than Excel’s limit of {{max}} characters and were cut off.', { max: MAX_CELL_CHARS }));
  return { bytes: zipSync(files, { level: 6 }), warnings };
}
