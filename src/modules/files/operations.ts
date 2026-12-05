import { tm } from '../../i18n/messages';
import { REPORT_FORMAT_PARAM } from '../../core/report';
import { ALL_KINDS, type OperationDef } from '../../core/types';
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

export const fileOperations: OperationDef[] = [renameFiles, hashFiles, fileInfo];
