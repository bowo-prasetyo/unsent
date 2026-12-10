import { tm, tmn } from '../../i18n/messages';
import { XMLBuilder, XMLParser, XMLValidator } from 'fast-xml-parser';
import Papa from 'papaparse';
import YAML from 'yaml';
import { decodeText, extensionFor, replaceExtension } from '../../core/detect';
import type { DataKind, ParamValues, RunContext, StudioFile } from '../../core/types';
import { attributesFirst, findRows, sanitizeXmlNames, toTable, toXmlDocument, typeColumn, typeDeep, unflatten, type Json } from './model';
import { pickSheet, readWorkbook, writeWorkbook, type Cell, type SheetInput } from './xlsx';

export interface ParseOptions {
  header: boolean;
  detectTypes: boolean;
  nest: boolean;
}

export interface SerializeOptions {
  indent: string;
  delimiter: string;
  header: boolean;
  xmlRoot: string;
  excelBom: boolean;
}

const ATTR_PREFIX = '@';
const TEXT_NODE = '#text';

/** Text formats. Excel is binary and goes through `xlsx.ts`. */
export type TextDataKind = Exclude<DataKind, 'xlsx'>;

export function parseData(kind: TextDataKind, text: string, opts: ParseOptions, warn: (m: string) => void): Json {
  switch (kind) {
    case 'json':
      try {
        return JSON.parse(text) as Json;
      } catch (err) {
        throw new Error(tm('tools.code.data.invalidJson', 'Invalid JSON: {{problem}}', { problem: err instanceof Error ? err.message : String(err) }));
      }
    case 'yaml': {
      const docs = YAML.parseAllDocuments(text);
      if (!Array.isArray(docs)) return null; // empty stream
      const error = docs.flatMap((d) => d.errors)[0];
      if (error) throw new Error(tm('tools.code.data.invalidYaml', 'Invalid YAML: {{problem}}', { problem: error.message }));
      if (docs.length > 1) {
        warn(tm('tools.code.data.yamlFileHas', 'The YAML file has several documents; they were combined into a list.'));
        return docs.map((d) => d.toJS() as Json);
      }
      return (docs[0]?.toJS() ?? null) as Json;
    }
    case 'xml': {
      const valid = XMLValidator.validate(text);
      if (valid !== true) throw new Error(tm('tools.code.data.invalidXmlLine', 'Invalid XML (line {{line}}): {{problem}}', { line: valid.err.line, problem: valid.err.msg }));
      const parser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: ATTR_PREFIX,
        textNodeName: TEXT_NODE,
        parseTagValue: false,
        parseAttributeValue: false,
        ignoreDeclaration: true,
        ignorePiTags: true,
        trimValues: true,
      });
      const value = attributesFirst(parser.parse(text) as Json);
      return opts.detectTypes ? typeDeep(value) : value;
    }
    case 'csv': {
      const result = Papa.parse<string[]>(text.replace(/^﻿/, ''), { skipEmptyLines: true, delimiter: '' });
      const fatal = result.errors.find((e) => e.type === 'Quotes');
      if (fatal) throw new Error(tm('tools.code.data.invalidCsvRow', 'Invalid CSV (row {{row}}): {{problem}}', { row: (fatal.row ?? 0) + 1, problem: fatal.message }));
      const rows = result.data;
      const [head = [], ...rest] = rows;
      const body = opts.header ? rest : rows;
      const width = Math.max(head.length, ...body.map((r) => r.length));
      if (opts.header && body.some((r) => r.length !== head.length)) warn(tm('tools.code.data.someRowsHave', 'Some rows have a different number of cells than the header.'));
      // Type column by column so a column never mixes numbers and text.
      const columnsTyped = Array.from({ length: width }, (_, c) => {
        const cells = body.map((r) => r[c] ?? '');
        return opts.detectTypes ? typeColumn(cells) : cells;
      });
      const cell = (row: number, col: number): Json => columnsTyped[col]![row] ?? null;
      if (!opts.header) return body.map((r, i) => r.map((_, c) => cell(i, c)));
      const columns = uniqueColumns(head);
      return body.map((_, i) => {
        const record = Object.fromEntries(columns.map((name, c) => [name, cell(i, c)]));
        return opts.nest ? unflatten(record) : record;
      });
    }
  }
}

/** Blank or repeated header names would collapse columns; make them unique. */
function uniqueColumns(head: string[]): string[] {
  const seen = new Map<string, number>();
  return head.map((h, i) => {
    const base = h.trim() || `column${i + 1}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}_${n}`;
  });
}

/**
 * Shape any value into a table for CSV or Excel: find the rows, flatten
 * nested values into dotted columns, and add a header row when asked.
 */
export function tableFor(value: Json, header: boolean, warn: (m: string) => void): { rows: Cell[][]; hasHeader: boolean } {
  const { rows, path } = findRows(value);
  if (path) warn(tm('tools.code.data.rowsWereTaken', 'Rows were taken from "{{path}}".', { path }));
  const { columns, body, flattened } = toTable(rows);
  if (flattened) warn(tm('tools.code.data.nestedDataWas', 'Nested data was flattened into dotted column names (e.g. "address.city").'));
  const isPositional = columns.every((c, i) => c === `column${i + 1}`) && rows.every(Array.isArray);
  const hasHeader = header && !isPositional;
  return { rows: hasHeader ? [columns, ...body] : body, hasHeader };
}

/** Sheet rows → JSON: records keyed by the header row, or plain arrays. */
export function rowsToJson(rows: Cell[][], header: boolean): Json {
  if (!header) return rows;
  const [head = [], ...body] = rows;
  const columns = uniqueColumns(head.map((h) => (h === null ? '' : String(h))));
  return body.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i] ?? null])));
}

export function serializeData(kind: TextDataKind, value: Json, opts: SerializeOptions, warn: (m: string) => void): string {
  switch (kind) {
    case 'json': {
      const indent = opts.indent === 'tab' ? '\t' : opts.indent === 'min' ? undefined : Number(opts.indent);
      return `${JSON.stringify(value, null, indent)}\n`;
    }
    case 'yaml':
      return YAML.stringify(value, { lineWidth: 0 });
    case 'xml': {
      const { value: safe, renamed } = sanitizeXmlNames(toXmlDocument(value, opts.xmlRoot));
      if (renamed) warn(tm('tools.code.data.someNamesWere', 'Some names were not valid XML element names and were adjusted (e.g. spaces became "_").'));
      const builder = new XMLBuilder({
        ignoreAttributes: false,
        attributeNamePrefix: ATTR_PREFIX,
        textNodeName: TEXT_NODE,
        format: true,
        indentBy: '  ',
        suppressEmptyNode: false,
      });
      return `<?xml version="1.0" encoding="UTF-8"?>\n${String(builder.build(safe)).trimEnd()}\n`;
    }
    case 'csv': {
      const { rows } = tableFor(value, opts.header, warn);
      const csv = Papa.unparse(rows as unknown[][], { delimiter: opts.delimiter, newline: '\r\n' });
      return `${opts.excelBom ? '\uFEFF' : ''}${csv}\r\n`;
    }
  }
}

const MIME: Record<DataKind, string> = {
  json: 'application/json',
  yaml: 'application/yaml',
  xml: 'application/xml',
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

const baseName = (name: string) => name.replace(/^.*\//, '').replace(/\.[^.]*$/, '');
const fail = (file: StudioFile, err: unknown): never => {
  throw new Error(`"${file.name}": ${err instanceof Error ? err.message : String(err)}`);
};

const parseOptions = (params: ParamValues): ParseOptions => ({
  header: Boolean(params.header),
  detectTypes: Boolean(params.detectTypes),
  nest: Boolean(params.nest),
});

/** The chosen sheet of a workbook, as rows exactly as Excel shows them. */
async function readSheet(file: StudioFile, params: ParamValues, warn: (m: string) => void): Promise<Cell[][]> {
  try {
    const { sheets, warnings } = readWorkbook(new Uint8Array(await file.blob.arrayBuffer()));
    warnings.forEach(warn);
    const sheet = pickSheet(sheets, String(params.sheet ?? ''));
    if (sheets.length > 1 && !String(params.sheet ?? '').trim()) {
      warn(tm('tools.code.data.convertedSheetWorkbook', 'Converted the sheet "{{name}}"; this workbook has {{sheets}} sheets. Choose one with "Sheet", or use “Excel sheets to CSV” for all of them.', { name: sheet.name, sheets: sheets.length }));
    }
    return sheet.rows;
  } catch (err) {
    return fail(file, err);
  }
}

/** Read any supported data file into a JSON value. Excel: one sheet, chosen by `sheet`. */
async function readValue(file: StudioFile, params: ParamValues, warn: (m: string) => void): Promise<Json> {
  if (file.kind === 'xlsx') return rowsToJson(await readSheet(file, params, warn), Boolean(params.header));
  try {
    return parseData(file.kind as TextDataKind, decodeText(new Uint8Array(await file.blob.arrayBuffer())), parseOptions(params), warn);
  } catch (err) {
    return fail(file, err);
  }
}

export async function convert([input]: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const from = input!.kind as DataKind;
  const to = params.to as DataKind;
  const name = from === to ? input!.name : replaceExtension(input!.name, extensionFor(to));
  const delimiter = params.delimiter === 'tab' ? '\t' : String(params.delimiter);

  // Sheet to table: pass the grid through untouched (blank headers stay blank, no JSON detour).
  if (from === 'xlsx' && (to === 'csv' || to === 'xlsx')) {
    const rows = await readSheet(input!, params, ctx.warn);
    if (to === 'csv') {
      const csv = `${params.excelBom ? '\uFEFF' : ''}${Papa.unparse(rows as unknown[][], { delimiter, newline: '\r\n' })}\r\n`;
      return [{ name, kind: 'csv', blob: new Blob([csv], { type: MIME.csv }), lastModified: input!.lastModified }];
    }
    const result = writeWorkbook([{ name: baseName(input!.name), rows, header: Boolean(params.header) }]);
    result.warnings.forEach(ctx.warn);
    return [{ name, kind: 'xlsx', blob: new Blob([result.bytes as Uint8Array<ArrayBuffer>], { type: MIME.xlsx }), lastModified: input!.lastModified }];
  }

  const value = await readValue(input!, params, ctx.warn);
  let body: BlobPart;
  if (to === 'xlsx') {
    const { rows, hasHeader } = tableFor(value, Boolean(params.header), ctx.warn);
    const result = writeWorkbook([{ name: baseName(input!.name), rows, header: hasHeader }]);
    result.warnings.forEach(ctx.warn);
    body = result.bytes as Uint8Array<ArrayBuffer>;
  } else {
    body = serializeData(
      to,
      value,
      {
        indent: String(params.indent),
        delimiter,
        header: Boolean(params.header),
        xmlRoot: String(params.xmlRoot),
        excelBom: Boolean(params.excelBom),
      },
      ctx.warn,
    );
  }
  return [{ name, kind: to, blob: new Blob([body], { type: MIME[to] }), lastModified: input!.lastModified }];
}

/** Every sheet of a workbook to its own CSV or JSON file. */
export async function splitSheets([input]: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  let read;
  try {
    read = readWorkbook(new Uint8Array(await input!.blob.arrayBuffer()));
  } catch (err) {
    return fail(input!, err);
  }
  read.warnings.forEach(ctx.warn);
  const sheets = read.sheets.filter((s) => params.hidden || !s.hidden);
  const skipped = read.sheets.length - sheets.length;
  if (skipped) ctx.warn(tmn('tools.code.data.hiddenSheets', '{{count}} hidden sheet was skipped.', '{{count}} hidden sheets were skipped.', skipped));
  const format = params.format === 'json' ? 'json' : 'csv';
  const base = baseName(input!.name);
  return sheets.map((sheet) => {
    const safe = sheet.name.replace(/[\\/:*?"<>|]/g, '-');
    const fileName = `${base} - ${safe}.${format}`;
    const text =
      format === 'json'
        ? `${JSON.stringify(rowsToJson(sheet.rows, Boolean(params.header)), null, 2)}\n`
        : `${Papa.unparse(sheet.rows as unknown[][], { delimiter: params.delimiter === 'tab' ? '\t' : String(params.delimiter), newline: '\r\n' })}\r\n`;
    return { name: fileName, kind: format, blob: new Blob([text], { type: MIME[format] }), lastModified: input!.lastModified };
  });
}

/** Several data files into one workbook, one sheet per file (every visible sheet of Excel inputs). */
export async function combineWorkbook(inputs: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const sheets: SheetInput[] = [];
  for (const file of inputs) {
    if (file.kind === 'xlsx') {
      let read;
      try {
        read = readWorkbook(new Uint8Array(await file.blob.arrayBuffer()));
      } catch (err) {
        return fail(file, err);
      }
      read.warnings.forEach(ctx.warn);
      const visible = read.sheets.filter((s) => !s.hidden);
      for (const sheet of visible) {
        sheets.push({ name: visible.length > 1 ? `${baseName(file.name)} - ${sheet.name}` : baseName(file.name), rows: sheet.rows, header: Boolean(params.header) });
      }
    } else {
      const { rows, hasHeader } = tableFor(await readValue(file, params, ctx.warn), Boolean(params.header), ctx.warn);
      sheets.push({ name: baseName(file.name), rows, header: hasHeader });
    }
  }
  const result = writeWorkbook(sheets);
  result.warnings.forEach(ctx.warn);
  const raw = String(params.fileName).trim();
  const name = raw.toLowerCase().endsWith('.xlsx') ? raw : `${raw}.xlsx`;
  return [{ name, kind: 'xlsx', blob: new Blob([result.bytes as Uint8Array<ArrayBuffer>], { type: MIME.xlsx }), lastModified: Date.now() }];
}

/** Keep, reorder, rename or remove columns, and clean rows, of a CSV or one sheet of a workbook. */
export async function editColumns([input]: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const { editTable, parseColumnList } = await import('./columns');
  let rows: Cell[][];
  let delimiter = ',';
  let bom = false;
  if (input!.kind === 'xlsx') rows = await readSheet(input!, params, ctx.warn);
  else {
    const bytes = new Uint8Array(await input!.blob.arrayBuffer());
    // Excel needs the UTF-8 byte order mark to read accents; keep it if the file had one.
    bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    const text = decodeText(bytes);
    // Cells as written: nothing is converted, so IDs, prices and leading zeros stay as they are.
    const result = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: false, delimiter: '' });
    const fatal = result.errors.find((e) => e.type === 'Quotes');
    if (fatal) fail(input!, new Error(tm('tools.code.data.invalidCsvRow', 'Invalid CSV (row {{row}}): {{problem}}', { row: (fatal.row ?? 0) + 1, problem: fatal.message })));
    delimiter = result.meta.delimiter || ',';
    // The line after the last row is not a row.
    rows = result.data.filter((r, i) => !(i === result.data.length - 1 && r.length === 1 && r[0] === ''));
  }
  if (rows.length === 0) fail(input!, new Error(tm('tools.code.columns.empty', 'The file has no rows.')));
  let edited;
  try {
    edited = editTable(rows, {
      mode: params.mode === 'remove' ? 'remove' : 'keep',
      columns: parseColumnList(String(params.columns)),
      trim: Boolean(params.trim),
      dropEmpty: Boolean(params.dropEmpty),
      dedupe: Boolean(params.dedupe),
      key: String(params.key),
    });
  } catch (err) {
    return fail(input!, err);
  }
  if (edited.trimmedCells) ctx.warn(tmn('tools.code.columns.trimmed', 'Removed extra spaces from {{count}} cell.', 'Removed extra spaces from {{count}} cells.', edited.trimmedCells));
  if (edited.emptyRows) ctx.warn(tmn('tools.code.columns.emptyRows', 'Removed {{count}} empty row.', 'Removed {{count}} empty rows.', edited.emptyRows));
  if (edited.duplicateRows) ctx.warn(tmn('tools.code.columns.duplicateRows', 'Removed {{count}} duplicate row.', 'Removed {{count}} duplicate rows.', edited.duplicateRows));
  if (input!.kind === 'xlsx') {
    const result = writeWorkbook([{ name: baseName(input!.name), rows: edited.rows, header: true }]);
    result.warnings.forEach(ctx.warn);
    return [{ name: input!.name, kind: 'xlsx', blob: new Blob([result.bytes as Uint8Array<ArrayBuffer>], { type: MIME.xlsx }), lastModified: input!.lastModified }];
  }
  const csv = `${bom ? '\uFEFF' : ''}${Papa.unparse(edited.rows as unknown[][], { delimiter, newline: '\r\n' })}\r\n`;
  return [{ name: input!.name, kind: 'csv', blob: new Blob([csv], { type: MIME.csv }), lastModified: input!.lastModified }];
}
