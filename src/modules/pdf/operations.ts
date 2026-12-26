import { tm } from '../../i18n/messages';
import type { InputInfo } from '../../core/memory';
import { IMAGE_KINDS, type OperationDef, type ParamDef } from '../../core/types';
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
    { key: 'fileName', type: 'text', label: 'Output file name', default: 'merged.pdf', validate: (v) => (v.trim() ? null : tm('tools.code.enterFileName', 'Enter a file name')) },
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
      validate: (v) => (v.trim() === '' ? tm('tools.code.pagesToKeep', 'List the pages to keep') : validatePageExpr(v)),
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
      validate: (v) => (v.trim() === '' ? tm('tools.code.pagesToDelete', 'List the pages to delete') : validatePageExpr(v)),
    },
  ],
  memory: ([i]) => (i?.size ?? 0) * 4,
  outputKind: pdfOnly,
  run: async (inputs, params, ctx) => (await impl()).deletePages(inputs, params, ctx),
};

export const pdfToText: OperationDef = {
  id: 'pdf.to-text',
  module: MODULE,
  title: 'PDF to text',
  description: 'Save the text of a PDF as a plain text file (.txt), to search, copy or edit it. Scanned pages have no text to save.',
  keywords: ['extract text', 'txt', 'convert', 'copy text', 'plain text', 'pdf to txt'],
  accepts: ['pdf'],
  cardinality: 'each',
  params: [
    pagesParam('Pages', 'Leave empty for all pages, or e.g. "1, 3-5".'),
    {
      key: 'layout',
      type: 'select',
      label: 'Lines',
      default: 'lines',
      options: [
        { value: 'lines', label: 'Keep line breaks as on the page' },
        { value: 'paragraphs', label: 'Join the lines of each paragraph' },
      ],
      help: 'Joined paragraphs are easier to paste into a document or an email; words broken by a hyphen at a line end are put back together.',
    },
    {
      key: 'pageBreaks',
      type: 'select',
      label: 'Between pages',
      default: 'marker',
      options: [
        { value: 'marker', label: 'A line with the page number' },
        { value: 'blank', label: 'A blank line' },
        { value: 'formfeed', label: 'A page-break character' },
      ],
    },
  ],
  // PDF.js parses the whole file in the worker; text is small next to it.
  memory: ([i]) => (i?.size ?? 0) * 4 + 64 * 1024 * 1024,
  outputKind: () => 'text',
  run: async (inputs, params, ctx) => (await import('./text')).toText(inputs, params, ctx),
};

export const markdownToPdf: OperationDef = {
  id: 'pdf.from-markdown',
  module: MODULE,
  title: 'Markdown to PDF',
  description: 'Turn Markdown (.md) files into PDFs, with headings, lists, tables, code, equations, links and pictures. Add the pictures the Markdown shows with it.',
  keywords: ['md to pdf', 'readme', 'convert', 'markdown', 'document', 'print', 'notes', 'math', 'latex', 'equations'],
  accepts: ['markdown', ...IMAGE_KINDS],
  cardinality: 'all-to-many',
  // Pictures alone are for Images to PDF.
  suggestWhen: (kinds) => kinds.includes('markdown'),
  params: [
    {
      key: 'pageSize',
      type: 'select',
      label: 'Page size',
      default: 'a4',
      options: [
        { value: 'a4', label: 'A4' },
        { value: 'letter', label: 'US Letter' },
      ],
    },
    {
      key: 'textSize',
      type: 'select',
      label: 'Text size',
      default: 'medium',
      options: [
        { value: 'small', label: 'Small (10 pt)' },
        { value: 'medium', label: 'Medium (11 pt)' },
        { value: 'large', label: 'Large (12.5 pt)' },
      ],
    },
    { key: 'pageNumbers', type: 'boolean', label: 'Page numbers', default: true },
  ],
  // The fonts (Japanese: about 6 MB a weight, parsed) and the pictures, decoded one at a time.
  memory: (inputs) => 96 * 1024 * 1024 + inputs.reduce((n, i) => n + i.size * (i.kind === 'markdown' ? 20 : 3), 0),
  outputKind: pdfOnly,
  run: async (inputs, params, ctx) => (await import('./markdown/run')).fromMarkdown(inputs, params, ctx),
};

const pageSizeOptions = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'US Letter' },
  { value: 'image', label: 'Same as each image' },
] as const;

/** Page settings for image pages, shared by Images to PDF and Combine into one PDF. */
const imagePageParams = (sizes: readonly { value: string; label: string }[], defaultSize: string, fileName: string): ParamDef[] => [
  {
    key: 'pageSize',
    type: 'select',
    label: 'Page size',
    default: defaultSize,
    options: sizes,
    help: 'Images are scaled to fit the page and centred.',
  },
  {
    key: 'orientation',
    type: 'select',
    label: 'Orientation',
    default: 'auto',
    options: [
      { value: 'auto', label: 'Match each image' },
      { value: 'portrait', label: 'Portrait' },
      { value: 'landscape', label: 'Landscape' },
    ],
    visibleWhen: (v) => v.pageSize !== 'image',
  },
  {
    key: 'margin',
    type: 'select',
    label: 'Margin',
    default: 'small',
    options: [
      { value: 'none', label: 'None' },
      { value: 'small', label: 'Small (10 mm)' },
      { value: 'large', label: 'Large (20 mm)' },
    ],
    visibleWhen: (v) => v.pageSize !== 'image',
  },
  { key: 'fileName', type: 'text', label: 'Output file name', default: fileName, validate: (v) => (v.trim() ? null : tm('tools.code.enterFileName', 'Enter a file name')) },
];

/** JPEG and PNG are copied in; other formats are decoded one at a time (4 bytes a pixel, plus the canvas). */
const imagePagesMemory = (inputs: InputInfo[]) =>
  inputs.reduce((n, i) => n + i.size * (i.kind === 'pdf' ? 3 : 2), 0) +
  Math.max(0, ...inputs.filter((i) => i.kind !== 'jpeg' && i.kind !== 'png' && i.kind !== 'pdf').map((i) => (i.pixels ?? i.size * 10) * 8));

export const imagesToPdf: OperationDef = {
  id: 'pdf.from-images',
  module: MODULE,
  title: 'Images to PDF',
  description: 'Turn photos, scans and screenshots into one PDF, one page per image, in the order shown.',
  keywords: ['jpg to pdf', 'png to pdf', 'photo', 'scan', 'convert', 'combine', 'picture'],
  accepts: IMAGE_KINDS,
  cardinality: 'all-to-one',
  params: imagePageParams(pageSizeOptions, 'a4', 'images.pdf'),
  memory: imagePagesMemory,
  outputKind: pdfOnly,
  run: async (inputs, params, ctx) => (await import('./fromImages')).fromImages(inputs, params, ctx),
};

export const combinePdf: OperationDef = {
  id: 'pdf.combine',
  module: MODULE,
  title: 'Combine into one PDF',
  description: 'Put PDFs and images together in one PDF, in the order shown. PDF pages are kept as they are; each image becomes a page.',
  keywords: ['merge', 'combine', 'join', 'images and pdf', 'scan', 'photo', 'attach', 'add image to pdf'],
  accepts: ['pdf', ...IMAGE_KINDS],
  cardinality: 'all-to-one',
  // For PDFs alone Merge PDFs is the tool, and for images alone Images to PDF.
  suggestWhen: (kinds) => kinds.includes('pdf') && kinds.some((k) => k !== 'pdf'),
  params: imagePageParams([{ value: 'pdf', label: 'Same as the first PDF' }, ...pageSizeOptions], 'pdf', 'combined.pdf'),
  memory: imagePagesMemory,
  outputKind: pdfOnly,
  run: async (inputs, params, ctx) => (await import('./fromImages')).combine(inputs, params, ctx),
};

export const pdfOperations: OperationDef[] = [mergePdf, splitPdf, rotatePdf, reorderPdf, deletePdfPages, pdfToText, markdownToPdf, imagesToPdf, combinePdf];
