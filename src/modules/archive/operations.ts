import { tm } from '../../i18n/messages';
import { REPORT_FORMAT_PARAM } from '../../core/report';
import { ALL_KINDS, DYNAMIC, type OperationDef } from '../../core/types';

const MODULE = 'archive';
/** fflate and the ZIP reader load inside the worker on first use. */
const impl = () => import('./impl');

export const createArchive: OperationDef = {
  id: 'archive.create',
  module: MODULE,
  title: 'Create ZIP',
  description: 'Put any files into one ZIP archive. Keeps folder paths and modification dates.',
  keywords: ['zip', 'compress', 'archive', 'bundle', 'pack', 'folder'],
  accepts: ALL_KINDS,
  cardinality: 'all-to-one',
  params: [
    { key: 'fileName', type: 'text', label: 'Archive name', default: 'archive.zip', validate: (v) => (v.trim() ? null : tm('tools.code.enterFileName', 'Enter a file name')) },
    {
      key: 'level',
      type: 'select',
      label: 'Compression',
      default: 'auto',
      help: 'Photos and videos are already compressed; "Automatic" stores them as-is and compresses everything else.',
      options: [
        { value: 'auto', label: 'Automatic (recommended)' },
        { value: 'max', label: 'Smallest file (slower)' },
        { value: 'store', label: 'No compression (fastest)' },
      ],
    },
  ],
  // Files are read in chunks; the archive itself is held in memory unless the batch spills to disk.
  memory: (inputs) => inputs.reduce((n, i) => n + i.size, 0) * 1.1,
  outputKind: () => 'zip',
  run: async (inputs, params, ctx) => (await impl()).create(inputs, params, ctx),
};

export const extractArchive: OperationDef = {
  id: 'archive.extract',
  module: MODULE,
  title: 'Extract ZIP',
  description: 'Unpack a ZIP archive. Unsafe paths are neutralised and suspected zip bombs are refused.',
  keywords: ['unzip', 'decompress', 'unpack', 'open zip', 'extract'],
  accepts: ['zip'],
  cardinality: 'each-to-many',
  params: [
    {
      key: 'folders',
      type: 'select',
      label: 'Folders',
      default: 'keep',
      options: [
        { value: 'keep', label: 'Keep folder paths' },
        { value: 'flatten', label: 'Flatten (file names only)' },
      ],
    },
    { key: 'skipSystem', type: 'boolean', label: 'Skip system files (__MACOSX, .DS_Store, Thumbs.db)', default: true },
  ],
  // The archive plus everything it expands to (known from its directory).
  memory: ([i]) => (i ? (i.uncompressed ?? i.size * 3) + i.size : 0),
  outputKind: () => DYNAMIC,
  run: async (inputs, params, ctx) => (await impl()).extract(inputs, params, ctx),
};

export const inspectArchive: OperationDef = {
  id: 'archive.inspect',
  module: MODULE,
  title: 'List ZIP contents',
  description: 'See every file in a ZIP (sizes, dates, compression, checksums) without extracting it.',
  keywords: ['list', 'view', 'contents', 'inspect', 'peek', 'what is in'],
  accepts: ['zip'],
  cardinality: 'each',
  params: [REPORT_FORMAT_PARAM],
  memory: ([i]) => (i?.size ?? 0) * 1.2,
  outputKind: (_input, params) => (params.format === 'json' ? 'json' : 'csv'),
  run: async (inputs, params) => (await impl()).inspect(inputs, params),
};

export const archiveOperations: OperationDef[] = [createArchive, extractArchive, inspectArchive];
