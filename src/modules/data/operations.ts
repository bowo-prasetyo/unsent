import { DATA_KINDS, type OperationDef, type OutputKind, type ParamValues } from '../../core/types';
import { xmlName } from './model';

const MODULE = 'data';
/** Parsers (papaparse, fast-xml-parser, yaml) load inside the worker on first use. */
const impl = () => import('./impl');

/** Show input-specific settings only when such input is present (or before files are added). */
const inputIs = (kind: OutputKind) => (_v: ParamValues, kinds: readonly OutputKind[]) => kinds.length === 0 || kinds.includes(kind);
const outputIs = (kind: string) => (v: ParamValues) => v.to === kind;

export const convertData: OperationDef = {
  id: 'data.convert',
  module: MODULE,
  title: 'Convert data files',
  description: 'Convert between CSV, JSON, XML and YAML, or reformat a file. Keeps ZIP codes, IDs and prices exactly as written.',
  keywords: ['csv to json', 'json to csv', 'xml to json', 'json to xml', 'yaml to json', 'json to yaml', 'csv to xml', 'format', 'pretty print', 'beautify', 'excel'],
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
      ],
    },
    {
      key: 'header',
      type: 'boolean',
      label: 'CSV has a header row',
      default: true,
      visibleWhen: (v, kinds) => inputIs('csv')(v, kinds) || v.to === 'csv',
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
      validate: (v) => (v.trim() && xmlName(v.trim()) === v.trim() ? null : 'Use letters, digits, "-" or "_"; start with a letter'),
      visibleWhen: outputIs('xml'),
    },
  ],
  outputKind: (_input, params) => params.to as OutputKind,
  run: async (inputs, params, ctx) => (await impl()).convert(inputs, params, ctx),
};

export const dataOperations: OperationDef[] = [convertData];
