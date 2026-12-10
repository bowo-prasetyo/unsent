import { tm } from '../../i18n/messages';
import type { InputInfo } from '../../core/memory';
import { DATA_KINDS, type OperationDef, type OutputKind, type ParamValues } from '../../core/types';
import { xmlName } from './model';
import { parseColumnList, validateColumnList } from './columns';

const MODULE = 'data';

/**
 * Parsed data is far larger than its text: JSON objects for each row cost
 * roughly 12× the CSV/JSON/XML size. A workbook expands from its ZIP, then
 * its XML is parsed.
 */
const dataMemory = (i: InputInfo | undefined) => {
  if (!i) return 0;
  return i.kind === 'xlsx' ? (i.uncompressed ?? i.size * 8) * 5 : i.size * 12;
};
/** Parsers (papaparse, fast-xml-parser, yaml) load inside the worker on first use. */
const impl = () => import('./impl');

/** Show input-specific settings only when such input is present (or before files are added). */
const inputIs = (kind: OutputKind) => (_v: ParamValues, kinds: readonly OutputKind[]) => kinds.length === 0 || kinds.includes(kind);
const outputIs = (kind: string) => (v: ParamValues) => v.to === kind;

export const convertData: OperationDef = {
  id: 'data.convert',
  module: MODULE,
  title: 'Convert data files',
  description: 'Convert between Excel (XLSX), CSV, JSON, XML and YAML, or reformat a file. Keeps ZIP codes, IDs and prices exactly as written.',
  keywords: ['csv to json', 'json to csv', 'xml to json', 'json to xml', 'yaml to json', 'json to yaml', 'csv to xml', 'excel to csv', 'csv to excel', 'xlsx', 'format', 'pretty print', 'beautify', 'excel'],
  accepts: DATA_KINDS,
  cardinality: 'each',
  params: [
    {
      key: 'to',
      type: 'select',
      label: 'Convert to',
      default: 'json',
      options: [
        { value: 'json', label: 'JSON' },
        { value: 'csv', label: 'CSV' },
        { value: 'xml', label: 'XML' },
        { value: 'yaml', label: 'YAML' },
        { value: 'xlsx', label: 'Excel (XLSX)' },
      ],
    },
    {
      key: 'sheet',
      type: 'text',
      label: 'Sheet',
      default: '',
      placeholder: 'First sheet',
      help: 'Sheet name or number. Leave empty for the first visible sheet.',
      visibleWhen: inputIs('xlsx'),
    },
    {
      key: 'header',
      type: 'boolean',
      label: 'First row is a header',
      help: 'Header names become JSON keys, or the bold, frozen first row in Excel.',
      default: true,
      visibleWhen: (v, kinds) => inputIs('csv')(v, kinds) || inputIs('xlsx')(v, kinds) || v.to === 'csv' || v.to === 'xlsx',
    },
    {
      key: 'detectTypes',
      type: 'boolean',
      label: 'Detect numbers and true/false',
      help: 'Only values that read back identically are converted, so "00123" stays text.',
      default: true,
      visibleWhen: (v, kinds) => inputIs('csv')(v, kinds) || inputIs('xml')(v, kinds),
    },
    {
      key: 'nest',
      type: 'boolean',
      label: 'Turn dotted columns into nested objects',
      help: '"address.city" becomes {"address": {"city": …}}.',
      default: false,
      visibleWhen: (v, kinds) => inputIs('csv')(v, kinds) && v.to !== 'csv',
    },
    {
      key: 'indent',
      type: 'select',
      label: 'Indentation',
      default: '2',
      options: [
        { value: '2', label: '2 spaces' },
        { value: '4', label: '4 spaces' },
        { value: 'tab', label: 'Tabs' },
        { value: 'min', label: 'Minified (one line)' },
      ],
      visibleWhen: outputIs('json'),
    },
    {
      key: 'delimiter',
      type: 'select',
      label: 'CSV delimiter',
      default: ',',
      options: [
        { value: ',', label: 'Comma (,)' },
        { value: ';', label: 'Semicolon (;) — Excel in many European locales' },
        { value: 'tab', label: 'Tab' },
        { value: '|', label: 'Pipe (|)' },
      ],
      visibleWhen: outputIs('csv'),
    },
    { key: 'excelBom', type: 'boolean', label: 'Excel-friendly encoding (UTF-8 BOM)', default: false, visibleWhen: outputIs('csv') },
    {
      key: 'xmlRoot',
      type: 'text',
      label: 'Root element name',
      default: 'root',
      validate: (v) => (v.trim() && xmlName(v.trim()) === v.trim() ? null : tm('tools.code.xmlName', 'Use letters, digits, "-" or "_"; start with a letter')),
      visibleWhen: outputIs('xml'),
    },
  ],
  memory: ([i]) => dataMemory(i),
  outputKind: (_input, params) => params.to as OutputKind,
  run: async (inputs, params, ctx) => (await impl()).convert(inputs, params, ctx),
};

const delimiterParam = {
  key: 'delimiter',
  type: 'select',
  label: 'CSV delimiter',
  default: ',',
  options: [
    { value: ',', label: 'Comma (,)' },
    { value: ';', label: 'Semicolon (;)' },
    { value: 'tab', label: 'Tab' },
  ],
} as const;

export const splitSheets: OperationDef = {
  id: 'data.split-sheets',
  module: MODULE,
  title: 'Excel sheets to CSV',
  description: 'Save every sheet of an Excel workbook as its own CSV or JSON file. Dates come out as ISO dates and values keep Excel’s precision.',
  keywords: ['excel to csv', 'xlsx to csv', 'all sheets', 'export sheets', 'split workbook', 'tabs'],
  accepts: ['xlsx'],
  cardinality: 'each-to-many',
  params: [
    {
      key: 'format',
      type: 'select',
      label: 'Save each sheet as',
      default: 'csv',
      options: [
        { value: 'csv', label: 'CSV' },
        { value: 'json', label: 'JSON' },
      ],
    },
    { ...delimiterParam, visibleWhen: (v) => v.format === 'csv' },
    { key: 'header', type: 'boolean', label: 'First row is a header', default: true, visibleWhen: (v) => v.format === 'json' },
    { key: 'hidden', type: 'boolean', label: 'Include hidden sheets', default: false },
  ],
  memory: ([i]) => dataMemory(i),
  outputKind: (_input, params) => (params.format === 'json' ? 'json' : 'csv'),
  run: async (inputs, params, ctx) => (await impl()).splitSheets(inputs, params, ctx),
};

export const combineWorkbook: OperationDef = {
  id: 'data.combine-workbook',
  module: MODULE,
  title: 'Combine into one Excel workbook',
  description: 'Put several CSV, JSON, XML, YAML or Excel files into one Excel workbook, one sheet per file, with bold, frozen headers.',
  keywords: ['combine csv', 'merge csv into excel', 'csv to xlsx', 'multiple csv', 'one workbook', 'sheets', 'tabs'],
  accepts: DATA_KINDS,
  cardinality: 'all-to-one',
  params: [
    { key: 'fileName', type: 'text', label: 'Workbook name', default: 'workbook.xlsx', validate: (v) => (v.trim() ? null : tm('tools.code.enterFileName', 'Enter a file name')) },
    { key: 'header', type: 'boolean', label: 'First row is a header', default: true },
    {
      key: 'detectTypes',
      type: 'boolean',
      label: 'Detect numbers and true/false',
      help: 'Numbers become real Excel numbers; "00123" stays text.',
      default: true,
      visibleWhen: (v, kinds) => inputIs('csv')(v, kinds) || inputIs('xml')(v, kinds),
    },
  ],
  memory: (inputs) => inputs.reduce((n, i) => n + dataMemory(i), 0),
  outputKind: () => 'xlsx',
  run: async (inputs, params, ctx) => (await impl()).combineWorkbook(inputs, params, ctx),
};

export const editColumns: OperationDef = {
  id: 'data.columns',
  module: MODULE,
  title: 'Edit columns',
  description: 'Keep, reorder, rename or remove the columns of a CSV or Excel file, and remove extra spaces, empty rows and duplicate rows. Values stay exactly as written.',
  keywords: ['columns', 'remove columns', 'delete columns', 'reorder columns', 'rename columns', 'select columns', 'duplicate rows', 'remove duplicates', 'dedupe', 'trim', 'clean csv', 'product list', 'sku'],
  accepts: ['csv', 'xlsx'],
  cardinality: 'each',
  params: [
    {
      key: 'mode',
      type: 'select',
      label: 'Columns',
      default: 'keep',
      options: [
        { value: 'keep', label: 'Keep only these, in this order' },
        { value: 'remove', label: 'Remove these' },
      ],
    },
    {
      key: 'columns',
      type: 'text',
      label: 'Column names',
      default: '',
      placeholder: 'e.g. SKU, Name > Title, Price',
      help: 'Separated by commas. Rename with “>”. Empty: every column, as it is.',
      validate: (v, values) => {
        const error = validateColumnList(v);
        if (error) return error;
        return values?.mode === 'remove' && parseColumnList(v).some((c) => c.to !== c.from) ? tm('tools.code.columns.renameRemoved', 'Columns can only be renamed when they are kept.') : null;
      },
    },
    { key: 'trim', type: 'boolean', label: 'Remove extra spaces', help: 'At the start and end of cells, and repeated spaces inside them.', default: true },
    { key: 'dropEmpty', type: 'boolean', label: 'Remove empty rows', default: true },
    { key: 'dedupe', type: 'boolean', label: 'Remove duplicate rows', help: 'The first of each is kept.', default: false },
    {
      key: 'key',
      type: 'text',
      label: 'Duplicates have the same',
      default: '',
      placeholder: 'Every column',
      help: 'A column such as SKU: rows with the same value in it are duplicates, whatever the rest.',
      visibleWhen: (v) => Boolean(v.dedupe),
    },
    {
      key: 'sheet',
      type: 'text',
      label: 'Sheet',
      default: '',
      placeholder: 'First sheet',
      help: 'Sheet name or number. The result has this sheet only.',
      visibleWhen: inputIs('xlsx'),
    },
  ],
  memory: ([i]) => dataMemory(i),
  outputKind: (input) => input,
  run: async (inputs, params, ctx) => (await impl()).editColumns(inputs, params, ctx),
};

export const dataOperations: OperationDef[] = [convertData, editColumns, splitSheets, combineWorkbook];
