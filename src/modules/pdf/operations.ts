import type { OperationDef } from '../../core/types';
import { validatePageExpr } from './pageRanges';

/**
 * PDF operation definitions. Implementations (and pdf-lib) are loaded on
 * first use, so the UI thread only ships the metadata; the heavy code
 * loads inside the worker that runs it.
 */
const impl = () => import('./impl');

const MODULE = 'pdf';
const pdfOnly = () => 'pdf' as const;

const pagesParam = (label: string, help: string, placeholder = 'All pages') =>
  ({
    key: 'pages',
    type: 'text',
    label,
    help,
    default: '',
    placeholder,
    validate: validatePageExpr,
  }) as const;

export const mergePdf: OperationDef = {
  id: 'pdf.merge',
  module: MODULE,
  title: 'Merge PDFs',
  description: 'Combine several PDFs into one document, in the order shown.',
  keywords: ['combine', 'join', 'append', 'concatenate'],
  accepts: ['pdf'],
  cardinality: 'all-to-one',
  minInputs: 2,
  params: [
    { key: 'fileName', type: 'text', label: 'Output file name', default: 'merged.pdf', validate: (v) => (v.trim() ? null : 'Enter a file name') },
  ],
  // Every source is parsed, then the merged document is serialised.
  memory: (inputs) => inputs.reduce((n, i) => n + i.size, 0) * 3,
  outputKind: pdfOnly,
  run: async (inputs, params, ctx) => (await impl()).merge(inputs, params, ctx),
};

export const splitPdf: OperationDef = {
  id: 'pdf.split',
  module: MODULE,
  title: 'Split PDF',
  description: 'Split a PDF into one file per page, or into the page ranges you choose.',
  keywords: ['separate', 'divide', 'burst', 'pages'],
  accepts: ['pdf'],
  cardinality: 'each-to-many',
  params: [
    {
      key: 'mode',
      type: 'select',
      label: 'Split into',
      default: 'every',
      options: [
        { value: 'every', label: 'One file per page' },
        { value: 'ranges', label: 'Custom ranges' },
      ],
    },
    {
      ...pagesParam('Ranges', 'Each comma-separated range becomes one file, e.g. "1-3, 4-6, 7-".', 'e.g. 1-3, 4-6'),
      visibleWhen: (v) => v.mode === 'ranges',
    },
  ],
  memory: ([i]) => (i?.size ?? 0) * 4,
  outputKind: pdfOnly,
  run: async (inputs, params, ctx) => (await impl()).split(inputs, params, ctx),
};

export const rotatePdf: OperationDef = {
  id: 'pdf.rotate',
  module: MODULE,
  title: 'Rotate PDF pages',
  description: 'Rotate all pages, or selected pages, by 90, 180 or 270 degrees.',
  keywords: ['turn', 'orientation', 'landscape', 'portrait'],
  accepts: ['pdf'],
  cardinality: 'each',
  params: [
    {
      key: 'angle',
      type: 'select',
      label: 'Rotate',
      default: '90',
      options: [
        { value: '90', label: '90° clockwise' },
        { value: '180', label: '180°' },
        { value: '270', label: '90° counter-clockwise' },
      ],
    },
    pagesParam('Pages', 'Leave empty for all pages, or e.g. "1, 3-5".'),
  ],
  memory: ([i]) => (i?.size ?? 0) * 4,
  outputKind: pdfOnly,
  run: async (inputs, params, ctx) => (await impl()).rotate(inputs, params, ctx),
};

export const reorderPdf: OperationDef = {
  id: 'pdf.reorder',
  module: MODULE,
  title: 'Reorder or extract pages',
  description: 'Build a new PDF from the pages you list, in the order you list them.',
  keywords: ['rearrange', 'extract', 'sort', 'select', 'reverse', 'organize'],
  accepts: ['pdf'],
  cardinality: 'each',
  params: [
    {
      ...pagesParam('New page order', 'e.g. "3, 1, 2" or "last-1" to reverse. Pages not listed are left out.', 'e.g. 3, 1, 2'),
      validate: (v) => (v.trim() === '' ? 'List the pages to keep' : validatePageExpr(v)),
    },
  ],
  memory: ([i]) => (i?.size ?? 0) * 4,
  outputKind: pdfOnly,
  run: async (inputs, params, ctx) => (await impl()).reorder(inputs, params, ctx),
};

export const deletePdfPages: OperationDef = {
  id: 'pdf.delete-pages',
  module: MODULE,
  title: 'Delete PDF pages',
  description: 'Remove the pages you list and keep everything else.',
  keywords: ['remove', 'drop', 'pages'],
  accepts: ['pdf'],
  cardinality: 'each',
  params: [
    {
      ...pagesParam('Pages to delete', 'e.g. "2, 5-7" or "last".', 'e.g. 2, 5-7'),
      validate: (v) => (v.trim() === '' ? 'List the pages to delete' : validatePageExpr(v)),
    },
  ],
  memory: ([i]) => (i?.size ?? 0) * 4,
  outputKind: pdfOnly,
  run: async (inputs, params, ctx) => (await impl()).deletePages(inputs, params, ctx),
};

export const pdfOperations: OperationDef[] = [mergePdf, splitPdf, rotatePdf, reorderPdf, deletePdfPages];
