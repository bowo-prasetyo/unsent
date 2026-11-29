import { XMLBuilder, XMLParser, XMLValidator } from 'fast-xml-parser';
import Papa from 'papaparse';
import YAML from 'yaml';
import { decodeText, extensionFor, replaceExtension } from '../../core/detect';
import type { DataKind, ParamValues, RunContext, StudioFile } from '../../core/types';
import { attributesFirst, findRows, sanitizeXmlNames, toTable, toXmlDocument, typeColumn, typeDeep, unflatten, type Json } from './model';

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

export function parseData(kind: DataKind, text: string, opts: ParseOptions, warn: (m: string) => void): Json {
  switch (kind) {
    case 'json':
      try {
        return JSON.parse(text) as Json;
      } catch (err) {
        throw new Error(`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
      }
    case 'yaml': {
      const docs = YAML.parseAllDocuments(text);
      if (!Array.isArray(docs)) return null; // empty stream
      const error = docs.flatMap((d) => d.errors)[0];
      if (error) throw new Error(`Invalid YAML: ${error.message}`);
      if (docs.length > 1) {
        warn('The YAML file has several documents; they were combined into a list.');
        return docs.map((d) => d.toJS() as Json);
      }
      return (docs[0]?.toJS() ?? null) as Json;
    }
    case 'xml': {
      const valid = XMLValidator.validate(text);
      if (valid !== true) throw new Error(`Invalid XML (line ${valid.err.line}): ${valid.err.msg}`);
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
      if (fatal) throw new Error(`Invalid CSV (row ${(fatal.row ?? 0) + 1}): ${fatal.message}`);
      const rows = result.data;
      const [head = [], ...rest] = rows;
      const body = opts.header ? rest : rows;
      const width = Math.max(head.length, ...body.map((r) => r.length));
      if (opts.header && body.some((r) => r.length !== head.length)) warn('Some rows have a different number of cells than the header.');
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

export function serializeData(kind: DataKind, value: Json, opts: SerializeOptions, warn: (m: string) => void): string {
  switch (kind) {
    case 'json': {
      const indent = opts.indent === 'tab' ? '\t' : opts.indent === 'min' ? undefined : Number(opts.indent);
      return `${JSON.stringify(value, null, indent)}\n`;
    }
    case 'yaml':
      return YAML.stringify(value, { lineWidth: 0 });
    case 'xml': {
      const { value: safe, renamed } = sanitizeXmlNames(toXmlDocument(value, opts.xmlRoot));
      if (renamed) warn('Some names were not valid XML element names and were adjusted (e.g. spaces became "_").');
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
      const { rows, path } = findRows(value);
      if (path) warn(`Rows were taken from "${path}".`);
      const { columns, body, flattened } = toTable(rows);
      if (flattened) warn('Nested data was flattened into dotted column names (e.g. "address.city").');
      const isPositional = columns.every((c, i) => c === `column${i + 1}`) && rows.every(Array.isArray);
      const data = opts.header && !isPositional ? [columns, ...body] : body;
      const csv = Papa.unparse(data as unknown[][], { delimiter: opts.delimiter, newline: '\r\n' });
      return `${opts.excelBom ? '﻿' : ''}${csv}\r\n`;
    }
  }
}

const MIME: Record<DataKind, string> = { json: 'application/json', yaml: 'application/yaml', xml: 'application/xml', csv: 'text/csv' };

export async function convert([input]: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const from = input!.kind as DataKind;
  const to = params.to as DataKind;
  const text = decodeText(new Uint8Array(await input!.blob.arrayBuffer()));
  let value: Json;
  try {
    value = parseData(from, text, { header: Boolean(params.header), detectTypes: Boolean(params.detectTypes), nest: Boolean(params.nest) }, ctx.warn);
  } catch (err) {
    throw new Error(`"${input!.name}": ${err instanceof Error ? err.message : String(err)}`);
  }
  const out = serializeData(
    to,
    value,
    {
      indent: String(params.indent),
      delimiter: params.delimiter === 'tab' ? '\t' : String(params.delimiter),
      header: Boolean(params.header),
      xmlRoot: String(params.xmlRoot),
      excelBom: Boolean(params.excelBom),
    },
    ctx.warn,
  );
  const name = from === to ? input!.name : replaceExtension(input!.name, extensionFor(to));
  return [{ name, kind: to, blob: new Blob([out], { type: MIME[to] }), lastModified: input!.lastModified }];
}
