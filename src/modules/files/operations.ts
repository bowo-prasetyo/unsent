import { tm } from '../../i18n/messages';
import { REPORT_FORMAT_PARAM } from '../../core/report';
import { ALL_KINDS, DATA_KINDS, type OperationDef } from '../../core/types';
import { ALGORITHMS } from './algorithms';
import { validatePattern, validateRegex } from './renamePattern';

const MODULE = 'file';
const impl = () => import('./impl');

export const renameFiles: OperationDef = {
  id: 'file.rename',
  module: MODULE,
  title: 'Batch rename',
  description: 'Rename many files at once with a pattern, numbering, dates, find-and-replace and case changes.',
  keywords: ['rename', 'bulk rename', 'numbering', 'sequence', 'file names', 'replace'],
  accepts: ALL_KINDS,
  cardinality: 'all-to-many',
  params: [
    {
      key: 'pattern',
      type: 'text',
      label: 'New name pattern',
      default: '{name}.{ext}',
      placeholder: 'e.g. holiday-{n:3}.{ext}',
      help: 'Tokens: {name} {ext} {n} {n:3} {date} {time} {type}',
      validate: validatePattern,
    },
    { key: 'find', type: 'text', label: 'Find (in {name})', default: '', placeholder: 'Optional' },
    { key: 'replace', type: 'text', label: 'Replace with', default: '', visibleWhen: (v) => String(v.find) !== '' },
    {
      key: 'regex',
      type: 'boolean',
      label: 'Find is a regular expression',
      default: false,
      visibleWhen: (v) => String(v.find) !== '',
    },
    {
      key: 'caseMode',
      type: 'select',
      label: 'Letter case',
      default: 'keep',
      options: [
        { value: 'keep', label: 'Keep as is' },
        { value: 'lower', label: 'lowercase' },
        { value: 'upper', label: 'UPPERCASE' },
        { value: 'slug', label: 'web-safe-slug' },
      ],
    },
    { key: 'start', type: 'number', label: 'Start number', default: 1, min: 0, max: 1_000_000, integer: true, visibleWhen: (v) => /\{n(:\d+)?\}/.test(String(v.pattern)) },
  ],
  // Names only; contents are never read.
  memory: () => 1024 * 1024,
  outputKind: (input) => input,
  run: async (inputs, params) => {
    // Regex validity depends on another param, so it is checked here.
    if (params.regex && params.find) {
      const error = validateRegex(String(params.find));
      if (error) throw new Error(tm('tools.code.files.find', 'Find: {{error}}', { error }));
    }
    return (await impl()).rename(inputs, params);
  },
};

export const hashFiles: OperationDef = {
  id: 'file.hash',
  module: MODULE,
  title: 'Checksums (hash)',
  description: 'Compute SHA-256, SHA-1, MD5 or CRC-32 checksums, or check a download against the published value.',
  keywords: ['hash', 'checksum', 'sha256', 'sha-256', 'md5', 'sha1', 'crc32', 'verify', 'integrity'],
  accepts: ALL_KINDS,
  cardinality: 'all-to-one',
  params: [
    { key: 'algorithm', type: 'select', label: 'Algorithm', default: 'sha256', options: ALGORITHMS.map(({ value, label }) => ({ value, label })) },
    {
      key: 'format',
      type: 'select',
      label: 'Output',
      default: 'sums',
      options: [{ value: 'sums', label: 'Checksum file (works with sha256sum -c)' }, ...REPORT_FORMAT_PARAM.options],
    },
    {
      key: 'expected',
      type: 'text',
      label: 'Expected checksum (optional)',
      default: '',
      placeholder: 'Paste to verify a download',
      validate: (v) => (v.trim() === '' || /^[0-9a-f]+$/i.test(v.trim()) ? null : tm('tools.code.checksumDigits', 'A checksum contains only 0-9 and a-f')),
      visibleWhen: (v) => v.format !== 'sums',
    },
  ],
  // Streamed in chunks: constant, whatever the file size.
  memory: () => 32 * 1024 * 1024,
  outputKind: (_input, params) => (params.format === 'json' ? 'json' : params.format === 'csv' ? 'csv' : 'text'),
  run: async (inputs, params, ctx) => (await impl()).hash(inputs, params, ctx),
};

export const fileInfo: OperationDef = {
  id: 'file.info',
  module: MODULE,
  title: 'File info',
  description: 'See what files really are: true type, size, dates, image dimensions, PDF details, camera data and whether photos reveal GPS location.',
  keywords: ['metadata', 'inspect', 'exif', 'properties', 'details', 'what type', 'gps', 'dimensions', 'file type'],
  accepts: ALL_KINDS,
  cardinality: 'all-to-one',
  params: [REPORT_FORMAT_PARAM],
  // Files are inspected one at a time; the largest one dominates.
  memory: (inputs) => Math.max(0, ...inputs.map((i) => i.size)) * 2,
  outputKind: (_input, params) => (params.format === 'json' ? 'json' : 'csv'),
  run: async (inputs, params, ctx) => (await impl()).info(inputs, params, ctx),
};

/** A list of names is a CSV or an Excel workbook. */
const isList = (k: string) => k === 'csv' || k === 'xlsx';

export const renameFromList: OperationDef = {
  id: 'file.rename-from-list',
  module: MODULE,
  title: 'Rename files from a list',
  description: 'Rename files from a CSV or Excel list of their current and new names, such as product photos by SKU. Add the files and the list together.',
  keywords: ['rename from csv', 'rename from excel', 'rename from list', 'sku', 'product photos', 'mapping', 'bulk rename', 'spreadsheet'],
  accepts: ALL_KINDS,
  cardinality: 'all-to-many',
  minInputs: 2,
  // Offered for files (photos, PDFs…) with one list among them, not for any pile of files.
  suggestWhen: (kinds) => kinds.filter(isList).length === 1 && kinds.some((k) => !(DATA_KINDS as readonly string[]).includes(k)),
  params: [
    { key: 'from', type: 'text', label: 'Current names', default: '', placeholder: 'Found automatically', help: 'The list’s column with the files’ names (with or without extensions), by name or number.' },
    { key: 'to', type: 'text', label: 'New names', default: '', placeholder: 'The first other column', help: 'The column with the new names, such as SKU. Files with the same new name are numbered: SKU, SKU-2, SKU-3.' },
    { key: 'keepExtension', type: 'boolean', label: 'Keep the extension', help: 'Add “.jpg” and the like when the new name has none.', default: true },
    {
      key: 'unmatched',
      type: 'select',
      label: 'Files not in the list',
      default: 'keep',
      options: [
        { value: 'keep', label: 'Keep their names' },
        { value: 'skip', label: 'Leave them out' },
      ],
    },
  ],
  // Names only, and the list.
  memory: (inputs) => Math.max(0, ...inputs.filter((i) => isList(i.kind)).map((i) => i.size * 12)) + 1024 * 1024,
  outputKind: (input) => input,
  run: async (inputs, params, ctx) => (await impl()).renameFromList(inputs, params, ctx),
};

export const fileOperations: OperationDef[] = [renameFiles, renameFromList, hashFiles, fileInfo];
