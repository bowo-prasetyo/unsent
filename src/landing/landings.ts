import type { ParamValues } from '../core/types';
import { MARKETPLACES, marketplaceParams, marketplacePixels, type Marketplace } from './marketplaces';

/**
 * Search-optimised landing pages. Each page is one operation with preset
 * settings and copy written for what people search for ("csv to json",
 * "merge pdf"). Pages are pre-rendered at build time, so the copy, FAQ and
 * structured data are in the static HTML that search engines read.
 *
 * Every operation has exactly one `primary` landing; its slug is the
 * canonical URL for that operation (`/tools/pdf.merge` → `/tools/merge-pdf`).
 */
export interface Landing {
  /** URL slug: lowercase words and hyphens, no dots (dots are operation ids). */
  slug: string;
  opId: string;
  primary?: boolean;
  /** Preset parameter values; their fields are hidden so the page does one thing. */
  params?: ParamValues;
  /** H1 and the main part of the <title>. */
  title: string;
  /** Meta description and lead paragraph (aim for 120–160 characters). */
  description: string;
  /** What to drop, for the drop zone: "CSV files". */
  inputLabel: string;
  /** File picker filter (extensions and MIME types). Drops are never restricted. */
  accept?: string;
  /** Short facts specific to this page, shown as bullet points. */
  highlights: string[];
  faq: { q: string; a: string }[];
  /** Slugs of related pages, for internal links. */
  related: string[];
}

export interface FaqItem {
  q: string;
  a: string;
}

// ---------------------------------------------------------------------------
// Shared copy
// ---------------------------------------------------------------------------

export const PRIVACY_FAQ: FaqItem = {
  q: 'Are my files uploaded to a server?',
  a: 'No. Everything runs inside your browser on your own device, and the page is not allowed to send data to any other site. Once loaded, it even works offline.',
};

/** What the background tool can and can't do (image.background). */
const BACKGROUND_FAQ: FaqItem = {
  q: 'Does it work on any photo?',
  a: 'It works on photos taken against a plain backdrop, such as a white sheet, a wall or a light box, which is how shop photos are best taken anyway. It finds the backdrop’s colour at the edges of the photo and removes what matches it. It doesn’t use AI, so there is nothing to download and nothing is guessed, but a photo with a busy background, such as a room or a carpet, is left as it was, and the page says so.',
};

const SHADOW_FAQ: FaqItem = {
  q: 'What about shadows, or parts of the product that disappear?',
  a: 'Raise the tolerance to remove soft shadows and uneven light. Lower it if light parts of the product, such as a white label, are removed with the backdrop. For the best results, light the backdrop evenly and keep the product a little away from it.',
};

/** Where HEIC photos open: the default build relies on the browser's decoder (README, "HEIC and patents"). */
const HEIC_FAQ: FaqItem = { q: 'Which browsers can open HEIC photos?', a: 'HEIC photos are decoded by your browser’s own decoder, on your device: Safari, and Chrome or Edge on most Mac, Windows and Android devices. Firefox can’t yet. If yours can’t, the page says so as soon as you add a photo. On an iPhone you can also take photos as JPEG: Settings → Camera → Formats → Most Compatible.' };

/** What becomes of an SVG's fonts, linked images and scripts when it is drawn into pixels. */
const SVG_FAQ: FaqItem = {
  q: 'Why is some text or a picture missing from my SVG?',
  a: 'SVGs are drawn the way browsers show them in web pages, which keeps them safe: scripts never run, and nothing is loaded from other files or websites. Text shows in the font named in the SVG if your device has it, otherwise in a similar one, and pictures linked from other files are left out. Fonts and pictures embedded in the SVG itself are drawn. The page tells you when an SVG links to other files.',
};

const VIDEO_MATCH_FAQ: FaqItem = {
  q: 'Why won’t some videos merge?',
  a: 'Joining without re-encoding needs every clip to have the same video and sound format, frame size and settings, as clips from one phone or camera do. When one differs, only what differs is re-encoded, by your browser, to match the first clip: the picture at the first clip’s size (other shapes get black bars), or the sound. The page says what was re-encoded and why. To never re-encode, choose “Stop” and you are told which clip differs instead.',
};
const VIDEO_BROWSER_FAQ: FaqItem = {
  q: 'Which browsers can re-encode?',
  a: 'Re-encoding uses your browser’s own video and sound encoders: recent Chrome, Edge, Firefox and Safari have them. Sound is re-encoded as AAC where the browser can (Safari, and Chrome or Edge on Windows and Mac), otherwise as Opus. To re-encode a clip, the browser must also be able to play it: HEVC (H.265) phone videos need Safari, or Chrome or Edge on Windows or Mac.',
};
const TRIM_FAQ: FaqItem = {
  q: 'Fast or exact?',
  a: 'A video can only start cleanly at a key frame, usually one every one to five seconds. A fast cut copies the video from the key frame before your start time, so no quality is lost, and marks the extra second or so to be skipped: players start where you asked. An exact cut re-encodes the picture so that the file starts on the very frame; the sound is still copied.',
};
const AUDIO_MATCH_FAQ: FaqItem = {
  q: 'Is the sound re-encoded?',
  a: 'Not when the files have the same format, sample rate and channels, as recordings from one app or one album usually do: they are copied end to end, with no loss. Otherwise the sound is re-encoded by your browser to match the first file. Browsers can’t write MP3, so MP3s that need re-encoding are saved as M4A.',
};
const VIDEO_SIZE_FAQ: FaqItem = {
  q: 'Is there a size limit?',
  a: 'Only your device’s storage. Files are read in pieces, and long videos and recordings are written to your device’s storage as they go, not held in memory.',
};
const VIDEO_JOINS_FAQ: FaqItem = {
  q: 'Will I notice the joins?',
  a: 'Picture and sound stay in sync at every join. At most, a faint click can be heard where a clip’s sound begins, because its first fraction of a second of sound is played without the moment before it.',
};

const BATCH_FAQ: FaqItem = {
  q: 'Can I process many files at once?',
  a: 'Yes. Drop as many files as you like and they are processed together; the only limit is your device’s memory. Download the results one by one or as a single ZIP.',
};

const ACCEPT = {
  csv: '.csv,.tsv,.txt,text/csv,text/tab-separated-values',
  json: '.json,application/json',
  xml: '.xml,application/xml,text/xml',
  yaml: '.yaml,.yml,application/yaml',
  markdown: '.md,.markdown,.mdown,.mkd,text/markdown,image/*,.heic,.heif',
  png: '.png,image/png',
  jpeg: '.jpg,.jpeg,image/jpeg',
  webp: '.webp,image/webp',
  avif: '.avif,image/avif',
  gif: '.gif,image/gif',
  bmp: '.bmp,image/bmp',
  heic: '.heic,.heif,image/heic,image/heif',
  svg: '.svg,image/svg+xml',
  image: 'image/*,.heic,.heif,.svg',
  pdf: '.pdf,application/pdf',
  video: '.mp4,.m4v,.mov,video/mp4,video/quicktime',
  mp4: '.mp4,.m4v,video/mp4',
  audio: '.m4a,.m4b,.mp3,.wav,audio/mp4,audio/mpeg,audio/wav,audio/x-wav',
  mp3: '.mp3,audio/mpeg',
  zip: '.zip,application/zip',
  xlsx: '.xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

// ---------------------------------------------------------------------------
// Data conversions
// ---------------------------------------------------------------------------

type DataFormat = 'csv' | 'json' | 'xml' | 'yaml' | 'xlsx';
const DATA_LABEL: Record<DataFormat, string> = { csv: 'CSV', json: 'JSON', xml: 'XML', yaml: 'YAML', xlsx: 'Excel' };
/** Slug words: people search for "excel", not "xlsx". */
const DATA_SLUG: Record<DataFormat, string> = { csv: 'csv', json: 'json', xml: 'xml', yaml: 'yaml', xlsx: 'excel' };

/** What happens in each direction, stated precisely. */
const DATA_NOTES: Partial<Record<`${DataFormat}-${DataFormat}`, string[]>> = {
  'csv-json': [
    'Each row becomes a JSON object keyed by the header row.',
    'Numbers and true/false are detected per column, so ZIP codes like 00123 and long IDs stay exactly as written.',
    'Optionally turn dotted columns such as address.city into nested objects.',
  ],
  'json-csv': [
    'Arrays of objects become rows; columns are the union of all keys, in first-seen order.',
    'Nested objects and arrays are flattened into dotted columns such as address.city.',
    'Choose comma, semicolon (European Excel) or tab, and an Excel-friendly UTF-8 BOM.',
  ],
  'xml-json': [
    'Attributes become "@name" keys and repeated elements become arrays.',
    'Numbers and true/false are detected only when they read back identically, so 0441013597 stays text.',
  ],
  'json-xml': [
    'Produces a single-rooted document; arrays become repeated elements.',
    'Keys starting with "@" become attributes; names that are not valid XML are adjusted and reported.',
  ],
  'yaml-json': ['Multi-document YAML files become a JSON list.', 'Anchors and aliases are resolved.'],
  'json-yaml': ['Strings that would otherwise read as numbers or booleans in YAML (like "00123" or "true") are quoted.', 'Long lines are never wrapped.'],
  'csv-xml': ['Each row becomes an <item> element under a root you can name.', 'Header names that are not valid XML element names are adjusted and reported.'],
  'xml-csv': ['The repeated element is found automatically (e.g. catalog → book) and each becomes a row.', 'Attributes become "@name" columns.'],
  'csv-yaml': ['Each row becomes a YAML mapping keyed by the header row.', 'Values are typed per column, so ZIP codes keep their leading zeros.'],
  'yaml-csv': ['Lists of mappings become rows; nested values are flattened into dotted columns.'],
  'xml-yaml': ['Attributes become "@name" keys and repeated elements become lists.', 'Codes with leading zeros, such as ZIP codes and ISBNs, are quoted, so they stay text.'],
  'xlsx-csv': [
    'Values come out as Excel shows them: 0.1+0.2 is 0.3, dates are ISO dates like 2024-03-01.',
    'Text cells keep leading zeros. Formulas give their last calculated result.',
    'Pick a sheet by name or number; for every sheet at once, use “Excel sheets to CSV”.',
  ],
  'csv-xlsx': [
    'Numbers become real Excel numbers; values like 00123 are stored as text, so Excel keeps the zeros.',
    'The header row is bold, frozen and has filter buttons; columns are sized to fit.',
    'Text is always stored as text, so a cell like =HYPERLINK(…) can never run as a formula.',
  ],
  'xlsx-json': [
    'Each row becomes a JSON object keyed by the header row, with real numbers and true/false.',
    'Dates become ISO dates like 2024-03-01, honouring workbooks saved with the 1904 date system.',
  ],
  'json-xlsx': [
    'Arrays of objects become rows; nested values are flattened into dotted columns such as address.city.',
    'The header row is bold, frozen and filterable; strings stay text, numbers stay numbers.',
  ],
};

function dataConversion(from: DataFormat, to: DataFormat, related: string[]): Landing {
  const F = DATA_LABEL[from];
  const T = DATA_LABEL[to];
  return {
    slug: `${DATA_SLUG[from]}-to-${DATA_SLUG[to]}`,
    opId: 'data.convert',
    params: { to },
    title: `${F} to ${T} converter`,
    description: `Convert ${F} files to ${T} in your browser. Free, no upload, no sign-up, and values like 00123 stay exactly as written. Converts many files at once.`,
    inputLabel: from === 'xlsx' ? 'Excel workbooks' : `${F} files`,
    accept: ACCEPT[from],
    highlights: DATA_NOTES[`${from}-${to}`] ?? [],
    faq: [
      PRIVACY_FAQ,
      {
        q: from === 'xlsx' ? 'Does it work with old .xls files?' : `What happens if my ${F} file is invalid?`,
        a:
          from === 'xlsx'
            ? 'It reads .xlsx and .xlsm workbooks (Excel 2007 and later, LibreOffice, Google Sheets downloads). Older .xls files must be re-saved as .xlsx first. Macros are never run.'
            : `The converter stops and tells you what is wrong${from === 'xml' ? ', including the line number' : ''}, instead of producing a half-converted file.`,
      },
      BATCH_FAQ,
    ],
    related,
  };
}

// ---------------------------------------------------------------------------
// Image conversions
// ---------------------------------------------------------------------------

type ImageFrom = 'png' | 'jpeg' | 'webp' | 'avif' | 'gif' | 'bmp' | 'heic' | 'svg';
type ImageTo = 'png' | 'jpeg' | 'webp' | 'avif';
const IMG_LABEL: Record<ImageFrom, string> = { png: 'PNG', jpeg: 'JPG', webp: 'WebP', avif: 'AVIF', gif: 'GIF', bmp: 'BMP', heic: 'HEIC', svg: 'SVG' };
const IMG_SLUG: Record<ImageFrom, string> = { png: 'png', jpeg: 'jpg', webp: 'webp', avif: 'avif', gif: 'gif', bmp: 'bmp', heic: 'heic', svg: 'svg' };

function imageNotes(from: ImageFrom, to: ImageTo): string[] {
  const notes: string[] = [];
  if (to === 'jpeg') notes.push('JPG has no transparency, so transparent areas are filled with a background colour (white by default).');
  if (to === 'png') notes.push('PNG is lossless: no further quality is lost, but files are usually larger than JPG or WebP.');
  if (to === 'webp') notes.push('WebP is typically 25–35% smaller than JPG at similar quality, and keeps transparency.');
  if (to === 'avif') notes.push('AVIF is usually the smallest of all at similar quality, and keeps transparency. Encoding takes a few seconds per photo.');
  if (from === 'gif') notes.push('Animated GIFs are converted using their first frame.');
  if (from === 'heic') {
    notes.push('Reads iPhone photos (HEIC/HEIF) with your browser’s own decoder: Safari, and Chrome or Edge on most Mac, Windows and Android devices.');
    notes.push('Photos come out upright. Camera details and GPS location are not carried over.');
  }
  if (from === 'jpeg' && to === 'jpeg') notes.push('EXIF and colour profile are kept unless you choose to remove them.');
  if (from === 'jpeg' && to !== 'jpeg') notes.push('Photos are turned upright using their EXIF orientation. Camera metadata is not carried into the new format.');
  if (from === 'svg') {
    notes.push('Drawn sharp at its own size or at 2, 3 or 4 times that, for high-resolution screens. Resize images draws it at any exact size.');
    notes.push('Drawn the way browsers show SVG in web pages: scripts never run, and nothing is loaded from other files or websites.');
    return notes;
  }
  notes.push('Choose the quality, or remove metadata such as GPS location before sharing.');
  return notes;
}

function imageConversion(from: ImageFrom, to: ImageTo, related: string[]): Landing {
  const F = IMG_LABEL[from];
  const T = IMG_LABEL[to];
  return {
    slug: `${IMG_SLUG[from]}-to-${IMG_SLUG[to]}`,
    opId: 'image.convert',
    params: { format: to },
    title: `${F} to ${T} converter`,
    description: `Convert ${F} images to ${T} in your browser. Free and private: images are never uploaded. Convert hundreds of images at once and download them as a ZIP.`,
    inputLabel: `${F} images`,
    accept: ACCEPT[from],
    highlights: imageNotes(from, to),
    faq: [
      PRIVACY_FAQ,
      {
        q: `Will converting ${F} to ${T} reduce quality?`,
        a:
          from === 'svg'
            ? to === 'png'
              ? 'PNG keeps every pixel exactly as drawn. An SVG is drawn afresh at the size you choose, so pick 2× or more for high-resolution screens rather than enlarging the PNG later.'
              : `${T} is a lossy format, so sharp edges and flat colours can blur slightly; at the default quality of 80% it is rarely visible. For logos and icons, PNG keeps edges crisp.`
            : to === 'png'
              ? 'Converting to PNG adds no further loss. Any quality already lost in the original stays lost.'
              : `${T} is a lossy format. At the default quality of 80% the difference is rarely visible; raise it for maximum fidelity.`,
      },
      ...(from === 'heic' ? [HEIC_FAQ] : []),
      ...(from === 'svg' ? [SVG_FAQ] : []),
      BATCH_FAQ,
    ],
    related,
  };
}

// ---------------------------------------------------------------------------
// The catalogue
// ---------------------------------------------------------------------------

const DATA_RELATED = ['excel-to-csv', 'csv-to-excel', 'csv-to-json', 'json-to-csv', 'xml-to-json', 'json-formatter'];
const IMG_RELATED = ['png-to-jpg', 'jpg-to-webp', 'jpg-to-avif', 'webp-to-png', 'compress-images', 'resize-images'];

// ---------------------------------------------------------------------------
// Marketplace photo pages (data in marketplaces.ts)
// ---------------------------------------------------------------------------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2026-12-10" → "December 2026". */
const monthYear = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
/** 2048 → "2 MB". */
const limitText = (kb: number) => (kb % 1024 === 0 ? `${kb / 1024} MB` : `${kb} KB`);

function marketplaceLanding(m: Marketplace): Landing {
  const { width, height } = marketplacePixels(m);
  const px = `${width} × ${height}`;
  const shape = m.ratio === '3:4' ? '3:4 portrait' : 'square';
  const limit = m.maxKB ? ` under ${limitText(m.maxKB)}` : '';
  const official = m.sources.filter((s) => s.official).length;
  const from =
    official === m.sources.length ? `${m.name}’s own help pages` : official > 0 ? `${m.name}’s help pages and sellers’ guides` : `sellers’ guides to ${m.name}`;
  const trimmed = Boolean(m.params?.trim);
  return {
    slug: m.slug,
    opId: 'image.canvas',
    params: marketplaceParams(m),
    title: m.title,
    description: `Make product photos fit ${m.name}: ${shape} ${px} px JPEG${limit}, nothing cropped. In your browser, no upload. Do hundreds at once.`,
    inputLabel: 'product photos',
    accept: ACCEPT.image,
    highlights: [
      `Each photo becomes a ${px} pixel JPEG${limit}, centred on a plain background: nothing is cropped, and small photos are enlarged to fit.`,
      m.rule,
      trimmed
        ? 'Plain borders around the product are trimmed first, so it fills the picture.'
        : 'Turn on “Trim plain borders first” to centre the product and make it fill the photo.',
      'Location and camera details are removed, so photos taken at home don’t show where you live.',
    ],
    faq: [
      PRIVACY_FAQ,
      {
        q: `Are these ${m.name}’s official numbers?`,
        a: `They come from ${from}, checked in ${monthYear(m.checked)}. Marketplaces change their rules, so if ${m.name} refuses a photo, check its seller help. Unsent is not affiliated with ${m.name}.`,
      },
      BATCH_FAQ,
      ...(m.faq ? [m.faq] : []),
    ],
    related: ['square-image', ...MARKETPLACES.filter((o) => o !== m).map((o) => o.slug).slice(0, 3)],
  };
}

export const LANDINGS: Landing[] = [
  // --- PDF -----------------------------------------------------------------
  {
    slug: 'merge-pdf',
    opId: 'pdf.merge',
    primary: true,
    title: 'Merge PDF files',
    description: 'Combine PDFs into one document in your browser. Free, private and without uploading: set the order with the arrows, and keep the first document’s title and author.',
    inputLabel: 'PDF files',
    accept: ACCEPT.pdf,
    highlights: [
      'Put files in any order with the arrows before merging.',
      'Keeps the first document’s title, author, keywords and dates.',
      'Tells you if bookmarks or form fields will not be carried over.',
    ],
    faq: [PRIVACY_FAQ, { q: 'Can I merge password-protected PDFs?', a: 'Not yet. Remove the password first; the tool tells you which file is protected.' }, BATCH_FAQ],
    related: ['split-pdf', 'reorder-pdf-pages', 'combine-pdf-and-images', 'images-to-pdf', 'delete-pdf-pages', 'pdf-to-text'],
  },
  {
    slug: 'split-pdf',
    opId: 'pdf.split',
    primary: true,
    title: 'Split PDF',
    description: 'Split a PDF into single pages or custom ranges in your browser: see every page and click where to split. Free, no upload, no watermark. Split many PDFs at once.',
    inputLabel: 'PDF files',
    accept: ACCEPT.pdf,
    highlights: ['See every page and click between two pages to split there.', 'One file per page, or ranges like "1-3, 4-6, 7-".', 'Each part keeps the original title and author.', 'Download all parts as one ZIP.'],
    faq: [PRIVACY_FAQ, { q: 'How do I write page ranges?', a: 'Separate ranges with commas: "1-3, 7" or "5-" for page 5 to the end. "last" means the final page.' }, BATCH_FAQ],
    related: ['merge-pdf', 'reorder-pdf-pages', 'delete-pdf-pages', 'pdf-to-text'],
  },
  {
    slug: 'rotate-pdf',
    opId: 'pdf.rotate',
    primary: true,
    title: 'Rotate PDF pages',
    description: 'Rotate all or selected PDF pages by 90°, 180° or 270° in your browser. Free and private. Forms and bookmarks are kept because the file is edited in place.',
    inputLabel: 'PDF files',
    accept: ACCEPT.pdf,
    highlights: ['Rotate every page, or click the pages to rotate and see the result before you save.', 'Edits the file in place, so forms, bookmarks and links survive.'],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['merge-pdf', 'split-pdf', 'reorder-pdf-pages'],
  },
  {
    slug: 'reorder-pdf-pages',
    opId: 'pdf.reorder',
    primary: true,
    title: 'Reorder or extract PDF pages',
    description: 'Rearrange PDF pages or extract the ones you need, in your browser: drag the page thumbnails, or type an order like "3, 1, 2". Free, private, no upload.',
    inputLabel: 'PDF files',
    accept: ACCEPT.pdf,
    highlights: ['Drag pages into order, or move them with the arrows.', 'Leave pages out to extract just the ones you need, and add them back any time.', 'Or type the order: "last-1" reverses the whole document.'],
    faq: [PRIVACY_FAQ, { q: 'How do I extract a few pages?', a: 'Leave out the pages you don’t want (× under a page), or type only the pages you want, for example "2, 5-7". The new PDF contains just those pages.' }],
    related: ['delete-pdf-pages', 'split-pdf', 'merge-pdf'],
  },
  {
    slug: 'delete-pdf-pages',
    opId: 'pdf.delete-pages',
    primary: true,
    title: 'Delete pages from a PDF',
    description: 'Remove pages from a PDF in your browser: click the pages to delete and keep everything else, including forms and bookmarks. Free, private, no upload.',
    inputLabel: 'PDF files',
    accept: ACCEPT.pdf,
    highlights: ['Click the pages to remove, or type them, e.g. "2, 5-7" or "last".', 'Edits the file in place, so everything else stays as it was.'],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['reorder-pdf-pages', 'split-pdf', 'merge-pdf'],
  },
  {
    slug: 'pdf-to-text',
    opId: 'pdf.to-text',
    primary: true,
    title: 'PDF to text',
    description: 'Convert a PDF to a plain text file (TXT) in your browser, to search, copy or edit its words. Free, private, no upload. Choose pages, and keep or join lines.',
    inputLabel: 'PDF files',
    accept: ACCEPT.pdf,
    highlights: [
      'Text comes out in reading order, with a blank line between paragraphs and columns read one after the other.',
      'Keep the line breaks as on the page, or join each paragraph’s lines to paste them into a document.',
      'Japanese, Chinese and Korean text comes out as text you can edit.',
      'All pages or the ones you choose, each marked with its page number.',
    ],
    faq: [
      PRIVACY_FAQ,
      { q: 'Why is some text missing?', a: 'A scanned page is a picture of text, not text, and reading text in pictures (OCR) is not something this tool does. The page tells you which pages have no text. Text in form fields and comments is not saved either; only the text printed on the pages is.' },
      { q: 'Does it keep the layout?', a: 'A text file has no fonts, pictures or tables, so only the words are kept. Lines and paragraphs are kept, columns are read one after the other, and each row of a table becomes a line with spaces between its cells. To keep the layout, keep the PDF.' },
      BATCH_FAQ,
    ],
    related: ['merge-pdf', 'split-pdf', 'markdown-to-pdf'],
  },
  {
    slug: 'markdown-to-pdf',
    opId: 'pdf.from-markdown',
    primary: true,
    title: 'Markdown to PDF',
    description: 'Convert Markdown (.md) files to PDF in your browser, with headings, lists, tables, code and pictures. Free, private, no upload. Bookmarks and links that work.',
    inputLabel: 'Markdown files',
    accept: ACCEPT.markdown,
    highlights: [
      'Headings, lists, task lists, tables, quotes and code blocks, laid out on A4 or US Letter pages.',
      'Add the pictures your Markdown shows along with the file, and they appear where they belong.',
      'Links stay clickable, and each heading becomes a bookmark to jump to.',
      'Equations written in LaTeX, between $ signs, are typeset as in a textbook: fractions, roots, matrices and more.',
      'Japanese and Chinese text is shown with a matching font, downloaded once when needed.',
    ],
    faq: [
      PRIVACY_FAQ,
      { q: 'Why is a picture missing?', a: 'Only files you add are used: nothing is downloaded from the web. Add the pictures your Markdown refers to along with the .md file; they are matched by name. A missing picture shows its description instead, and the page tells you which.' },
      { q: 'Which Markdown does it understand?', a: 'GitHub-flavoured Markdown: headings, emphasis, lists and task lists, tables, quotes, code blocks, links and pictures. YAML front matter is left out, except its title. Simple HTML such as <b> or <br> is understood; other HTML is shown as plain text.' },
      { q: 'Are equations supported?', a: 'Yes. LaTeX equations are typeset with MathJax: $…$ or \\(…\\) within a line, and $$…$$, \\[…\\] or a ```math block on their own. They stay sharp at any zoom, and copying one gives its LaTeX. An equation with a mistake is shown in red as written.' },
      BATCH_FAQ,
    ],
    related: ['pdf-to-text', 'images-to-pdf', 'merge-pdf'],
  },
  {
    slug: 'images-to-pdf',
    opId: 'pdf.from-images',
    primary: true,
    title: 'Images to PDF',
    description: 'Turn photos, scans and screenshots into one PDF in your browser: JPG, PNG, iPhone HEIC, WebP, AVIF, GIF or BMP. Free, private, no upload. A4, Letter or image size.',
    inputLabel: 'images',
    accept: ACCEPT.image,
    highlights: [
      'One page per image, in the order shown. Set the order with the arrows.',
      'JPG and PNG files go in unchanged, so photos keep their full quality.',
      'Phone photos taken sideways come out upright.',
      'A4, US Letter or pages the size of each image, with optional margins.',
    ],
    faq: [
      PRIVACY_FAQ,
      { q: 'Are my photos compressed?', a: 'JPG and PNG files are copied into the PDF exactly as they are. HEIC, WebP, AVIF, GIF and BMP must be converted, because PDF can’t hold them: to PNG when they have transparency, otherwise to high-quality JPG.' },
      { q: 'Can I make one PDF per image?', a: 'This tool makes one PDF from all the images. To get separate files, run it on one image at a time, or split the PDF afterwards with Split PDF.' },
      { q: 'What about animated GIFs?', a: 'Only the first frame is used.' },
    ],
    related: ['jpg-to-pdf', 'png-to-pdf', 'merge-pdf', 'compress-images'],
  },
  {
    slug: 'jpg-to-pdf',
    opId: 'pdf.from-images',
    title: 'JPG to PDF',
    description: 'Convert JPG photos and scans to a PDF in your browser, without uploading them. Photos are embedded unchanged at full quality, and sideways phone photos come out upright.',
    inputLabel: 'JPG images',
    accept: ACCEPT.jpeg,
    highlights: [
      'Your JPGs are embedded byte for byte: no re-compression, no quality loss.',
      'Combine many photos into one PDF, one page each.',
      'Pages fit A4 or US Letter, or match each photo.',
    ],
    faq: [PRIVACY_FAQ, { q: 'Will the PDF be much bigger than my photos?', a: 'No. Because the JPGs are copied in as they are, the PDF is about as large as the photos together. To make it smaller, compress or resize the photos first and add “Images to PDF” as the next step.' }],
    related: ['images-to-pdf', 'png-to-pdf', 'merge-pdf', 'compress-images'],
  },
  {
    slug: 'png-to-pdf',
    opId: 'pdf.from-images',
    title: 'PNG to PDF',
    description: 'Convert PNG screenshots and graphics to a PDF in your browser. Free, private, no upload. Transparency is kept, and many PNGs become one PDF, one page each.',
    inputLabel: 'PNG images',
    accept: ACCEPT.png,
    highlights: ['PNGs are embedded losslessly, with their transparency.', 'Choose A4, US Letter or pages the size of each screenshot.'],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['images-to-pdf', 'jpg-to-pdf', 'merge-pdf'],
  },
  {
    slug: 'heic-to-pdf',
    opId: 'pdf.from-images',
    title: 'HEIC to PDF',
    description: 'Turn iPhone HEIC photos into a PDF in your browser, without uploading them. Photos come out upright, one per page, on A4, Letter or pages the size of each photo.',
    inputLabel: 'HEIC photos',
    accept: ACCEPT.heic,
    highlights: [
      'Reads iPhone photos (HEIC/HEIF) with your browser’s own decoder: Safari, and Chrome or Edge on most Mac, Windows and Android devices.',
      'One page per photo, in the order shown, upright.',
      'Camera details and GPS location are not carried into the PDF.',
    ],
    faq: [PRIVACY_FAQ, HEIC_FAQ, { q: 'Why are my photos converted?', a: 'PDF can’t hold HEIC images, so each photo is embedded as a high-quality JPG.' }],
    related: ['heic-to-jpg', 'images-to-pdf', 'jpg-to-pdf'],
  },
  {
    slug: 'combine-pdf-and-images',
    opId: 'pdf.combine',
    primary: true,
    title: 'Combine PDFs and images into one PDF',
    description: 'Put PDFs, scans and photos together in one PDF, in the order you choose, right in your browser. Free and private: nothing is uploaded. PDF pages stay as they are.',
    inputLabel: 'PDFs and images',
    accept: `${ACCEPT.pdf},${ACCEPT.image}`,
    highlights: [
      'Mix PDFs with JPG, PNG, iPhone HEIC and other images; set the order with the arrows.',
      'PDF pages are copied unchanged. Each image becomes a page, upright.',
      'Image pages match the size of the first PDF, or choose A4, US Letter or the image size.',
      'Keeps the first PDF’s title and author.',
    ],
    faq: [
      PRIVACY_FAQ,
      { q: 'How do I add a scanned page to a PDF?', a: 'Drop the PDF and the scan (a photo or image) together, put them in order with the arrows, and press Process.' },
      { q: 'Are images compressed?', a: 'JPG and PNG images are embedded exactly as they are. HEIC, WebP, AVIF, GIF and BMP are converted, because PDF can’t hold them.' },
    ],
    related: ['merge-pdf', 'images-to-pdf', 'jpg-to-pdf', 'heic-to-pdf'],
  },

  // --- Images --------------------------------------------------------------
  {
    slug: 'resize-images',
    opId: 'image.resize',
    primary: true,
    title: 'Resize images',
    description: 'Resize JPG, PNG and WebP images to any size in your browser: fit, crop or stretch. Free and private. Resize hundreds of photos at once.',
    inputLabel: 'images',
    accept: ACCEPT.image,
    highlights: [
      'Fit inside a box, cover and crop the centre, or stretch to an exact size.',
      'Set one side to 0 to keep the aspect ratio.',
      'Small images are never enlarged unless you ask. JPEG EXIF and colour profiles are kept.',
      'SVG images are drawn at exactly the size you choose, so they stay sharp at any size.',
    ],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['compress-images', 'jpg-to-webp', 'convert-images', 'svg-to-png'],
  },
  {
    slug: 'compress-images',
    opId: 'image.compress',
    primary: true,
    title: 'Compress images',
    description: 'Make JPG, PNG and WebP images smaller in your browser with MozJPEG, OxiPNG and libwebp. No upload. Optionally switch to WebP or AVIF and strip location.',
    inputLabel: 'images',
    accept: ACCEPT.image,
    highlights: [
      'Already well-compressed images are kept as they are instead of growing (unless you remove metadata, which requires re-encoding).',
      'Uses open-source encoders (MozJPEG, OxiPNG, libwebp) that make smaller files than the browser’s own.',
      'Switch to WebP or AVIF for the smallest files.',
      'Remove EXIF metadata, including GPS location, while you compress.',
    ],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['resize-images', 'jpg-to-webp', 'png-to-webp'],
  },
  {
    slug: 'convert-images',
    opId: 'image.convert',
    primary: true,
    title: 'Convert images',
    description: 'Convert images between PNG, JPG, WebP and AVIF in your browser. Reads GIF, BMP and SVG too. Free, private, and fast for hundreds of files at once.',
    inputLabel: 'images',
    accept: ACCEPT.image,
    highlights: ['Write PNG, JPG, WebP or AVIF; read GIF, BMP and SVG as well.', 'Pick the quality and a background colour for transparency.', 'SVG images are drawn sharp, at their own size or 2, 3 or 4 times larger.'],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: IMG_RELATED,
  },
  {
    slug: 'remove-photo-metadata',
    opId: 'image.strip-metadata',
    primary: true,
    title: 'Remove EXIF and GPS location from photos',
    description: 'Strip GPS location, camera details and other hidden data from JPEG, PNG and WebP images without re-compressing them. In your browser; nothing is uploaded.',
    inputLabel: 'photos',
    accept: [ACCEPT.jpeg, ACCEPT.png, ACCEPT.webp].join(','),
    highlights: [
      'Lossless: the picture data is copied byte for byte, so quality is exactly the same.',
      'Removes EXIF (GPS, camera, dates, thumbnails), XMP, IPTC and comments.',
      'Keeps the orientation so photos stay upright, and the colour profile so colours stay right; both can be removed too.',
    ],
    faq: [
      PRIVACY_FAQ,
      { q: 'How is this different from compressing with “Metadata: Remove”?', a: 'Compressing re-encodes the image, which changes the pixels. This tool only removes the metadata, so the image itself is untouched.' },
      BATCH_FAQ,
    ],
    related: ['check-photo-location', 'compress-images', 'resize-images'],
  },
  imageConversion('png', 'jpeg', ['jpg-to-png', 'png-to-webp', 'compress-images']),
  imageConversion('png', 'avif', ['jpg-to-avif', 'png-to-webp', 'compress-images']),
  imageConversion('jpeg', 'avif', ['png-to-avif', 'jpg-to-webp', 'compress-images']),
  imageConversion('jpeg', 'png', ['png-to-jpg', 'jpg-to-webp', 'resize-images']),
  imageConversion('png', 'webp', ['webp-to-png', 'jpg-to-webp', 'compress-images']),
  imageConversion('jpeg', 'webp', ['webp-to-jpg', 'png-to-webp', 'compress-images']),
  imageConversion('webp', 'png', ['webp-to-jpg', 'png-to-webp', 'convert-images']),
  imageConversion('webp', 'jpeg', ['webp-to-png', 'jpg-to-webp', 'convert-images']),
  imageConversion('avif', 'jpeg', ['avif-to-png', 'webp-to-jpg', 'convert-images']),
  imageConversion('avif', 'png', ['avif-to-jpg', 'webp-to-png', 'convert-images']),
  imageConversion('gif', 'png', ['png-to-jpg', 'convert-images']),
  imageConversion('bmp', 'png', ['png-to-jpg', 'convert-images']),
  imageConversion('svg', 'png', ['svg-to-jpg', 'resize-images', 'convert-images']),
  imageConversion('svg', 'jpeg', ['svg-to-png', 'resize-images', 'convert-images']),
  imageConversion('heic', 'jpeg', ['heic-to-png', 'heic-to-pdf', 'compress-images']),
  imageConversion('heic', 'png', ['heic-to-jpg', 'heic-to-pdf', 'convert-images']),

  {
    slug: 'square-image',
    opId: 'image.canvas',
    primary: true,
    title: 'Make images square',
    description: 'Make photos square without cropping: centre them on a white or transparent background, in your browser. For shops, marketplaces and profiles. No upload.',
    inputLabel: 'images',
    accept: ACCEPT.image,
    highlights: [
      'Nothing is cropped: each photo is centred and the space around it filled with a colour of your choice, or left transparent.',
      'Choose a size and a margin, or another shape such as 4:5 portrait or 16:9.',
      'Trim plain borders first, so the subject is centred and fills the picture.',
      'Keep files under a size limit: the quality is lowered only as much as needed.',
    ],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['resize-images', 'white-background-product-photos', 'shopee-product-image-size', 'amazon-product-image-size'],
  },
  ...MARKETPLACES.map(marketplaceLanding),
  {
    slug: 'white-background-product-photos',
    opId: 'image.background',
    primary: true,
    params: { fill: 'colour', colour: '#ffffff' },
    title: 'Make product photo backgrounds pure white',
    description: 'Turn the grey, uneven backdrop of product photos into pure white, as Amazon and other shops ask. In your browser: nothing is uploaded. Hundreds at once.',
    inputLabel: 'product photos',
    accept: ACCEPT.image,
    highlights: [
      'The backdrop becomes pure white (#ffffff), the colour Amazon asks for in main images, and the product is left as it was.',
      'For photos taken against a plain backdrop: a white sheet, a wall, a light box or a paper sweep, even with uneven light.',
      'Smooth edges: the outline is blended, with the backdrop’s grey taken out of it.',
      'Then make them square, or the size a marketplace asks for, in the same workflow.',
    ],
    faq: [PRIVACY_FAQ, BACKGROUND_FAQ, SHADOW_FAQ, BATCH_FAQ],
    related: ['remove-plain-background', 'change-background-colour', 'amazon-product-image-size', 'square-image'],
  },
  {
    slug: 'remove-plain-background',
    opId: 'image.background',
    params: { fill: 'transparent' },
    title: 'Remove a plain background from photos',
    description: 'Make the plain background of product photos and logos transparent, saved as PNG. In your browser, with nothing uploaded and nothing to install.',
    inputLabel: 'photos',
    accept: ACCEPT.image,
    highlights: [
      'The backdrop becomes transparent; JPEG photos are saved as PNG, which can keep it.',
      'For photos and scans with a plain background: products on a white sheet or wall, logos and signatures on paper.',
      'Gaps inside the subject, such as inside a mug handle, can be made transparent too.',
      'A photo with a busy background is left as it was, and the page says so.',
    ],
    faq: [PRIVACY_FAQ, BACKGROUND_FAQ, SHADOW_FAQ],
    related: ['white-background-product-photos', 'change-background-colour', 'add-logo-to-photos', 'square-image'],
  },
  {
    slug: 'change-background-colour',
    opId: 'image.background',
    params: { fill: 'colour' },
    title: 'Change the background colour of product photos',
    description: 'Replace the plain backdrop of product photos with any colour, such as your brand’s, the same on every photo. In your browser, with nothing uploaded.',
    inputLabel: 'product photos',
    accept: ACCEPT.image,
    highlights: [
      'Choose any colour as a hex code, such as #f5efe6, and every photo gets the same background.',
      'For photos taken against a plain backdrop; the product itself is left as it was.',
      'Smooth edges: the outline is blended into the new colour.',
      'Save it as a workflow to give the next batch the same background in two clicks.',
    ],
    faq: [PRIVACY_FAQ, BACKGROUND_FAQ, BATCH_FAQ],
    related: ['white-background-product-photos', 'remove-plain-background', 'square-image', 'add-watermark'],
  },
  {
    slug: 'add-watermark',
    opId: 'image.watermark',
    primary: true,
    title: 'Add a watermark to photos',
    description: 'Add your name or logo to photos in your browser: in a corner, or repeated across the picture so it can’t be cropped off. Hundreds at once. No upload.',
    inputLabel: 'photos',
    accept: ACCEPT.image,
    highlights: [
      'Text or a logo, in a corner, in the middle, or repeated at an angle across the whole picture.',
      'Choose its size, colour and opacity. A thin outline keeps text readable on light and dark photos.',
      'Save it as a workflow, logo included, and watermark the next batch in two clicks.',
      'Resize photos or make them square in the same workflow, before the watermark goes on.',
    ],
    faq: [
      PRIVACY_FAQ,
      {
        q: 'Can a watermark be removed?',
        a: 'One in a corner can be cropped off, and any watermark can be painted over with enough effort. One repeated across the picture is the hardest to remove, so use that for the photos you most want to protect.',
      },
      BATCH_FAQ,
    ],
    related: ['watermark-id-card', 'add-logo-to-photos', 'resize-images', 'square-image'],
  },
  {
    slug: 'add-logo-to-photos',
    opId: 'image.watermark',
    params: { kind: 'logo' },
    title: 'Add a logo to photos',
    description: 'Put your logo on photos in your browser, in a corner or across the picture, at the size and opacity you choose. Your photos and logo stay on your device.',
    inputLabel: 'photos',
    accept: ACCEPT.image,
    highlights: [
      'Choose a PNG, JPEG or WebP logo; a PNG with a transparent background looks best.',
      'Place it in a corner, in the middle, or repeated across the picture, at the size and opacity you choose.',
      'Save it as a workflow: the logo is kept with it, in this browser.',
      'Works on hundreds of product photos at once.',
    ],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['add-watermark', 'square-image', 'shopee-product-image-size', 'resize-images'],
  },
  {
    slug: 'watermark-id-card',
    opId: 'image.watermark',
    params: { kind: 'text', layout: 'tiled', metadata: 'strip' },
    title: 'Watermark a copy of your ID card',
    description: 'Write what a copy of your ID card or passport is for across it, so it can’t be reused for anything else. In your browser: your ID never leaves your device.',
    inputLabel: 'photos or scans of your ID',
    accept: ACCEPT.image,
    highlights: [
      'Write who the copy is for, what for, and the date, such as “For PT Example job application only, 10/12/2026”.',
      'The text is repeated at an angle across the whole picture, so it can’t be cropped off or cut out.',
      'Location and camera details are removed from the photo.',
      'Nothing is uploaded: the page isn’t allowed to send your ID anywhere, and it works offline.',
    ],
    faq: [
      PRIVACY_FAQ,
      {
        q: 'Why watermark a copy of my ID?',
        a: 'A plain copy of an ID card can be used to open accounts or borrow money in your name. A copy marked with who it is for, what for and the date is only good for that.',
      },
      {
        q: 'Will the ID still be readable?',
        a: 'Yes: at the starting opacity the card shows through the text. Make the watermark smaller or more transparent if it hides details the recipient needs.',
      },
    ],
    related: ['add-watermark', 'remove-photo-metadata', 'images-to-pdf', 'add-logo-to-photos'],
  },
  {
    slug: 'remove-duplicate-photos',
    opId: 'image.duplicates',
    primary: true,
    title: 'Remove duplicate photos',
    description: 'Find copies of the same photo, even resized or saved as another format, and keep one of each: the largest. In your browser, with nothing uploaded.',
    inputLabel: 'photos',
    accept: ACCEPT.image,
    highlights: [
      'Finds identical files, and the same picture saved at another size, quality or format: a JPEG and its smaller WebP copy are one photo.',
      'Keeps the largest copy of each, or the first in the list, and leaves out the rest. Your files are not changed or deleted.',
      'Get only the extra copies instead, to check them, or a list of every set of copies as a spreadsheet.',
      'Add more steps to the same workflow: remove the duplicates, then resize or compress what is left.',
    ],
    faq: [
      PRIVACY_FAQ,
      {
        q: 'How does it know two photos are the same?',
        a: 'It shrinks each photo to a tiny grey picture and compares their overall shapes of light and dark, which hardly change when a photo is resized or saved again, and also their colours and proportions. A cropped, edited or black-and-white version is not counted as a copy.',
      },
      {
        q: 'Does it delete anything?',
        a: 'No. The browser can’t touch the files on your device: you get the photos to keep as a download, and decide yourself what to do with the originals.',
      },
      BATCH_FAQ,
    ],
    related: ['find-similar-photos', 'list-duplicate-photos', 'compress-images', 'resize-images'],
  },
  {
    slug: 'find-similar-photos',
    opId: 'image.duplicates',
    params: { match: 'similar' },
    title: 'Find similar photos',
    description: 'Find near-identical photos, such as burst shots and retakes, as well as exact copies, and keep the best of each set. In your browser, no upload.',
    inputLabel: 'photos',
    accept: ACCEPT.image,
    highlights: [
      'Groups burst shots, retakes from the same spot and copies at other sizes or formats.',
      'Keeps the largest of each set, or the first in the list; or choose to get only the others, to look through them.',
      'Choose “A list of the copies” to see the sets as a spreadsheet and decide yourself.',
      'Photos with a different subject, framing or colours are left alone.',
    ],
    faq: [
      PRIVACY_FAQ,
      {
        q: 'Will it keep the sharpest shot?',
        a: 'It keeps the one with the most pixels, then the largest file, which is not always the sharpest. For bursts, choose “Only the extra copies” or “A list of the copies” and check them before deleting anything.',
      },
      BATCH_FAQ,
    ],
    related: ['remove-duplicate-photos', 'list-duplicate-photos', 'compress-images'],
  },
  {
    slug: 'list-duplicate-photos',
    opId: 'image.duplicates',
    params: { output: 'report' },
    title: 'List duplicate photos',
    description: 'Get a spreadsheet of the duplicate photos in a folder: each set of copies, which one to keep, and their sizes. Nothing is removed. In your browser, no upload.',
    inputLabel: 'photos',
    accept: ACCEPT.image,
    highlights: [
      'One row per copy: its set, its name, whether to keep it, how it matches, and its size in pixels and bytes.',
      'CSV opens in Excel or Google Sheets; JSON is there for scripts.',
      'Every file is kept: use the list to tidy up a folder or a product catalogue yourself.',
    ],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['remove-duplicate-photos', 'find-similar-photos', 'check-photo-location'],
  },
  // --- Video ---------------------------------------------------------------
  {
    slug: 'merge-videos',
    opId: 'video.merge',
    primary: true,
    title: 'Merge videos',
    description: 'Join MP4 and MOV clips into one video in your browser, without uploading. Clips from one phone or camera join without re-encoding; others are re-encoded to match.',
    inputLabel: 'videos',
    accept: ACCEPT.video,
    highlights: [
      'Clips recorded with the same settings are joined without re-encoding, so picture and sound lose no quality, and it takes seconds.',
      'Put the clips in any order with the arrows. Phone videos recorded upright stay upright.',
      'Clips that differ in size, shape or sound are re-encoded by your browser to match the first one, and only in what differs.',
      'The location and other details recorded in the clips are not copied into the merged video.',
    ],
    faq: [PRIVACY_FAQ, VIDEO_MATCH_FAQ, VIDEO_BROWSER_FAQ, VIDEO_SIZE_FAQ, VIDEO_JOINS_FAQ],
    related: ['merge-mp4', 'trim-video', 'extract-audio-from-video'],
  },
  {
    slug: 'merge-mp4',
    opId: 'video.merge',
    title: 'Merge MP4 files',
    description: 'Join MP4 videos into one file in your browser, without uploading them. Clips from the same phone or camera are copied end to end, with no quality loss. Free and private.',
    inputLabel: 'MP4 videos',
    accept: ACCEPT.mp4,
    highlights: [
      'Clips recorded with the same settings are copied end to end, not re-encoded: no quality is lost.',
      'Long videos are fine: they are read in pieces and written to your device as they go.',
      'Location and other details from the clips are left out of the merged file.',
    ],
    faq: [PRIVACY_FAQ, VIDEO_MATCH_FAQ, VIDEO_JOINS_FAQ],
    related: ['merge-videos', 'trim-video', 'zip-files'],
  },
  {
    slug: 'trim-video',
    opId: 'video.trim',
    primary: true,
    title: 'Trim a video',
    description: 'Cut the start and end off an MP4 or MOV video in your browser, without uploading it. Fast cuts lose no quality; exact cuts re-encode only the picture.',
    inputLabel: 'videos',
    accept: ACCEPT.video,
    highlights: [
      'Type the start and end, in minutes and seconds (1:30) or seconds (90). Leave the end empty to keep the rest.',
      'A fast cut copies the video as it is: no quality is lost, and it takes seconds.',
      'An exact cut starts on the very frame, by re-encoding the picture; the sound is copied.',
      'Trim several videos at once with the same times. Location and other details are left out.',
    ],
    faq: [PRIVACY_FAQ, TRIM_FAQ, VIDEO_SIZE_FAQ],
    related: ['merge-videos', 'extract-audio-from-video', 'trim-audio'],
  },
  {
    slug: 'extract-audio-from-video',
    opId: 'video.extract-audio',
    primary: true,
    title: 'Extract audio from a video',
    description: 'Save the sound of an MP4 or MOV video as an M4A file in your browser, without uploading it. Copied, not re-encoded: no quality is lost. Free and private.',
    inputLabel: 'videos',
    accept: ACCEPT.video,
    highlights: [
      'The sound is copied as it is, so nothing is lost, and it takes seconds even for long videos.',
      'M4A plays on phones, computers and in music apps. Uncompressed sound, as some cameras record, is saved as WAV.',
      'Extract from several videos at once: one audio file each.',
    ],
    faq: [PRIVACY_FAQ, { q: 'Can I get an MP3?', a: 'Not yet: browsers can’t write MP3, and converting would lose quality. M4A (AAC) sounds the same or better at the same size, and plays nearly everywhere MP3 does.' }],
    related: ['trim-audio', 'merge-audio', 'trim-video'],
  },

  // --- Audio -----------------------------------------------------------------
  {
    slug: 'merge-audio',
    opId: 'audio.merge',
    primary: true,
    title: 'Merge audio files',
    description: 'Join MP3, M4A or WAV files into one in your browser, without uploading them. Files with the same format and settings join without re-encoding. Free and private.',
    inputLabel: 'audio files',
    accept: ACCEPT.audio,
    highlights: [
      'Put the files in any order with the arrows: chapters, voice memos, parts of a recording.',
      'Files with the same format and settings are joined end to end, without re-encoding or loss.',
      'Others are re-encoded by your browser to match the first file.',
    ],
    faq: [PRIVACY_FAQ, AUDIO_MATCH_FAQ, VIDEO_SIZE_FAQ],
    related: ['merge-mp3', 'trim-audio', 'merge-videos'],
  },
  {
    slug: 'merge-mp3',
    opId: 'audio.merge',
    title: 'Merge MP3 files',
    description: 'Join MP3 files into one MP3 in your browser, without uploading them. MP3s with the same sample rate are joined without re-encoding: no quality is lost.',
    inputLabel: 'MP3 files',
    accept: ACCEPT.mp3,
    highlights: [
      'MP3s with the same sample rate and channels are joined frame by frame, without re-encoding, whatever their bitrate.',
      'Put the files in any order with the arrows.',
      'Nothing is uploaded: the files never leave your device.',
    ],
    faq: [PRIVACY_FAQ, AUDIO_MATCH_FAQ],
    related: ['merge-audio', 'trim-audio', 'zip-files'],
  },
  {
    slug: 'trim-audio',
    opId: 'audio.trim',
    primary: true,
    title: 'Trim audio',
    description: 'Cut an MP3, M4A or WAV file to the part you want, in your browser, without uploading it and without re-encoding. Free and private.',
    inputLabel: 'audio files',
    accept: ACCEPT.audio,
    highlights: [
      'Type the start and end, in minutes and seconds (1:30) or seconds (90).',
      'Cut without re-encoding: MP3 and M4A to within a few hundredths of a second, WAV to the sample.',
      'Make a ringtone, or keep the part of a recording that matters.',
    ],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['merge-audio', 'extract-audio-from-video', 'trim-video'],
  },

  // --- Archives ------------------------------------------------------------
  {
    slug: 'zip-files',
    opId: 'archive.create',
    primary: true,
    title: 'Create a ZIP file',
    description: 'Put files into one ZIP archive in your browser without uploading them. Keeps modification dates, and skips re-compressing photos so it stays fast.',
    inputLabel: 'files',
    highlights: ['Any number and type of files.', 'Photos and archives are stored as-is; everything else is compressed.', 'Keeps modification dates, and folder paths of files extracted here.'],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['unzip-files', 'view-zip-contents', 'bulk-rename-files'],
  },
  {
    slug: 'unzip-files',
    opId: 'archive.extract',
    primary: true,
    title: 'Unzip files online',
    description: 'Extract ZIP archives in your browser with no upload and no software to install. Blocks unsafe paths and zip bombs, and skips __MACOSX junk.',
    inputLabel: 'ZIP files',
    accept: ACCEPT.zip,
    highlights: [
      'Paths that try to escape the folder ("zip slip") are made safe.',
      'Suspected zip bombs are refused before anything is unpacked.',
      'Each extracted file’s type is detected, so you can keep working on it here.',
    ],
    faq: [PRIVACY_FAQ, { q: 'Can it open password-protected ZIPs?', a: 'Not yet. Encrypted archives are detected and reported instead of failing silently.' }],
    related: ['zip-files', 'view-zip-contents'],
  },
  {
    slug: 'view-zip-contents',
    opId: 'archive.inspect',
    primary: true,
    title: 'View ZIP contents',
    description: 'See what is inside a ZIP without extracting it: names, sizes, dates, compression and CRC-32. Runs in your browser; nothing is uploaded.',
    inputLabel: 'ZIP files',
    accept: ACCEPT.zip,
    highlights: ['Nothing is decompressed, so it is instant even for large archives.', 'Flags encrypted entries and unsafe paths.', 'Download the listing as CSV or JSON.'],
    faq: [PRIVACY_FAQ],
    related: ['unzip-files', 'zip-files'],
  },

  // --- Data ----------------------------------------------------------------
  {
    slug: 'data-converter',
    opId: 'data.convert',
    primary: true,
    title: 'Excel, CSV, JSON, XML and YAML converter',
    description: 'Convert data between Excel, CSV, JSON, XML and YAML in any direction, in your browser. Keeps leading zeros and IDs exact. Free and private.',
    inputLabel: 'Excel, CSV, JSON, XML or YAML files',
    accept: [ACCEPT.xlsx, ACCEPT.csv, ACCEPT.json, ACCEPT.xml, ACCEPT.yaml].join(','),
    highlights: ['Any direction between five formats, or reformat a file.', 'Values like 00123, 1.50 and long IDs are never altered.'],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: DATA_RELATED,
  },
  dataConversion('xlsx', 'csv', ['excel-sheets-to-csv', 'csv-to-excel', 'excel-to-json']),
  dataConversion('csv', 'xlsx', ['merge-csv-into-excel', 'excel-to-csv', 'json-to-excel']),
  dataConversion('xlsx', 'json', ['json-to-excel', 'excel-to-csv', 'json-formatter']),
  dataConversion('json', 'xlsx', ['excel-to-json', 'csv-to-excel', 'json-to-csv']),
  {
    slug: 'excel-sheets-to-csv',
    opId: 'data.split-sheets',
    primary: true,
    title: 'Export all Excel sheets to CSV',
    description: 'Save every sheet of an Excel workbook as a separate CSV (or JSON) file in one go, in your browser. Free and private: your workbook is never uploaded.',
    inputLabel: 'Excel workbooks',
    accept: ACCEPT.xlsx,
    highlights: [
      'One file per sheet, named after the workbook and the sheet.',
      'Hidden sheets are skipped unless you include them.',
      'Dates become ISO dates; numbers keep Excel’s 15-digit precision.',
    ],
    faq: [PRIVACY_FAQ, { q: 'Does it work with old .xls files?', a: 'It reads .xlsx and .xlsm workbooks. Older .xls files must be re-saved as .xlsx first. Macros are never run.' }, BATCH_FAQ],
    related: ['excel-to-csv', 'merge-csv-into-excel', 'excel-to-json'],
  },
  {
    slug: 'merge-csv-into-excel',
    opId: 'data.combine-workbook',
    primary: true,
    title: 'Combine CSV files into one Excel workbook',
    description: 'Merge several CSV, JSON or Excel files into one Excel workbook with a sheet per file, in your browser. Bold, frozen headers. Free, private, no upload.',
    inputLabel: 'CSV, JSON or Excel files',
    accept: [ACCEPT.csv, ACCEPT.json, ACCEPT.xlsx, ACCEPT.xml, ACCEPT.yaml].join(','),
    highlights: [
      'One sheet per file, named after the file.',
      'Numbers become real Excel numbers; values like 00123 stay text.',
      'Every header row is bold, frozen and has filter buttons.',
    ],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['csv-to-excel', 'excel-sheets-to-csv', 'json-to-excel'],
  },
  dataConversion('csv', 'json', ['json-to-csv', 'csv-to-xml', 'csv-to-yaml', 'json-formatter']),
  dataConversion('json', 'csv', ['csv-to-json', 'json-to-xml', 'json-to-yaml', 'json-formatter']),
  dataConversion('xml', 'json', ['json-to-xml', 'xml-to-csv', 'xml-to-yaml', 'json-formatter']),
  dataConversion('json', 'xml', ['xml-to-json', 'csv-to-xml', 'json-to-csv']),
  dataConversion('yaml', 'json', ['json-to-yaml', 'yaml-to-csv', 'json-formatter']),
  dataConversion('json', 'yaml', ['yaml-to-json', 'csv-to-yaml', 'json-to-csv']),
  dataConversion('csv', 'xml', ['xml-to-csv', 'csv-to-json']),
  dataConversion('xml', 'csv', ['csv-to-xml', 'xml-to-json']),
  dataConversion('csv', 'yaml', ['yaml-to-csv', 'csv-to-json']),
  dataConversion('yaml', 'csv', ['csv-to-yaml', 'yaml-to-json']),
  dataConversion('xml', 'yaml', ['xml-to-json', 'yaml-to-json', 'xml-to-csv']),
  {
    slug: 'json-formatter',
    opId: 'data.convert',
    params: { to: 'json', indent: '2' },
    title: 'JSON formatter and validator',
    description: 'Pretty-print and validate JSON files in your browser. Invalid JSON is reported with the reason. Free, private, no upload, any file size your device can hold.',
    inputLabel: 'JSON files',
    accept: ACCEPT.json,
    highlights: ['Formats with 2 spaces; switch to 4 spaces or tabs.', 'Invalid JSON stops with a clear error instead of a broken file.'],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['json-minifier', 'json-to-csv', 'json-to-yaml'],
  },
  {
    slug: 'json-minifier',
    opId: 'data.convert',
    params: { to: 'json', indent: 'min' },
    title: 'JSON minifier',
    description: 'Minify JSON files to a single line in your browser, removing all whitespace. Validates as it goes. Free and private: files are never uploaded.',
    inputLabel: 'JSON files',
    accept: ACCEPT.json,
    highlights: ['Removes all insignificant whitespace.', 'Invalid JSON is reported instead of being minified.'],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['json-formatter', 'json-to-csv'],
  },


  {
    slug: 'edit-csv-columns',
    opId: 'data.columns',
    primary: true,
    title: 'Remove, reorder and rename CSV columns',
    description: 'Keep the columns you need, in the order you want, under new names, in CSV or Excel files. Trim spaces and drop empty rows. In your browser, no upload.',
    inputLabel: 'CSV or Excel files',
    accept: `${ACCEPT.csv},${ACCEPT.xlsx}`,
    highlights: [
      'Write the columns to keep, in order: “SKU, Name > Title, Price” keeps three and renames Name to Title. Or list the ones to remove.',
      'Values stay exactly as written: IDs, prices and leading zeros (“00123”) are not turned into numbers.',
      'Removes spaces around values and empty rows, as exports and pasted lists often have. Optionally removes duplicate rows too.',
      'Keeps the file’s delimiter and encoding: a semicolon CSV from Excel stays one. Save it as a workflow for next month’s export.',
    ],
    faq: [
      PRIVACY_FAQ,
      {
        q: 'What if a column name has a comma in it?',
        a: 'Put it in double quotes, as in a CSV: “"Size, cm" > Size”. Columns can also be given by number: 1 is the first.',
      },
      BATCH_FAQ,
    ],
    related: ['remove-duplicate-rows', 'rename-files-from-csv', 'csv-to-excel', 'excel-to-csv'],
  },
  {
    slug: 'remove-duplicate-rows',
    opId: 'data.columns',
    params: { dedupe: true },
    title: 'Remove duplicate rows from a CSV',
    description: 'Remove repeated rows from CSV or Excel files, or keep one row per SKU, email or other value, and the first of each. In your browser, no upload.',
    inputLabel: 'CSV or Excel files',
    accept: `${ACCEPT.csv},${ACCEPT.xlsx}`,
    highlights: [
      'Rows that match in every column are duplicates; or name one column, such as SKU, for one row per value.',
      'The first row of each is kept, and the order stays as it was.',
      'By SKU or another column, spaces around values and letter case don’t hide a duplicate: “ab-1 ” and “AB-1” are the same.',
      'Values stay exactly as written, so leading zeros and long IDs survive.',
    ],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['edit-csv-columns', 'remove-duplicate-photos', 'csv-to-excel'],
  },
  // --- Files ---------------------------------------------------------------
  {
    slug: 'bulk-rename-files',
    opId: 'file.rename',
    primary: true,
    title: 'Bulk rename files',
    description: 'Rename many files at once with patterns, numbering, dates, find and replace, and case changes. In your browser, with no upload. Download as a ZIP.',
    inputLabel: 'files',
    highlights: [
      'Patterns like "holiday-{n:3}.{ext}" give holiday-001.jpg, holiday-002.jpg…',
      'Use {date} and {time} from each file, find and replace with plain text or regex.',
      'Characters that are invalid on Windows or macOS are replaced automatically.',
    ],
    faq: [PRIVACY_FAQ, { q: 'Does renaming change the files?', a: 'No. Only the names change; the contents are byte-for-byte identical.' }],
    related: ['zip-files', 'file-type-checker'],
  },
  {
    slug: 'rename-files-from-csv',
    opId: 'file.rename-from-list',
    primary: true,
    title: 'Rename files from a CSV or Excel list',
    description: 'Rename photos and other files from a spreadsheet of their current and new names, such as product photos by SKU. In your browser, no upload.',
    inputLabel: 'files and a CSV or Excel list',
    highlights: [
      'Add the files and the list together. The column with the files’ names is found by itself, with or without extensions; the new names come from the first other column, or the one you choose.',
      'Several photos of one product are numbered: SKU.jpg, SKU-2.jpg, SKU-3.jpg.',
      'Files keep their extension and their contents: only the names change.',
      'Files the list doesn’t name keep their names, or are left out if you choose.',
    ],
    faq: [
      PRIVACY_FAQ,
      {
        q: 'What should the list look like?',
        a: 'A first row with column names, then a row per file: for example “photo,sku” and “IMG_0412.jpg,MUG-RED”. Any CSV or the first sheet of an Excel workbook works, and other columns are ignored.',
      },
      { q: 'Does renaming change the files?', a: 'No. Only the names change; the contents are byte-for-byte identical.' },
    ],
    related: ['bulk-rename-files', 'edit-csv-columns', 'remove-duplicate-photos', 'square-image'],
  },
  {
    slug: 'checksum-calculator',
    opId: 'file.hash',
    primary: true,
    title: 'File checksum calculator',
    description: 'Calculate SHA-256, SHA-1, SHA-512, MD5 or CRC-32 checksums of files in your browser, or verify a download against its published checksum. No upload.',
    inputLabel: 'files',
    highlights: ['Output works with sha256sum -c.', 'Paste an expected checksum to verify a download.'],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['sha256-checksum', 'md5-checksum', 'file-type-checker'],
  },
  {
    slug: 'sha256-checksum',
    opId: 'file.hash',
    params: { algorithm: 'sha256' },
    title: 'SHA-256 checksum calculator',
    description: 'Get the SHA-256 hash of any file in your browser, or check a download against its published SHA-256. Free, instant, and files are never uploaded.',
    inputLabel: 'files',
    highlights: ['Produces a SHA256SUMS.txt that sha256sum -c accepts.', 'Choose CSV output and paste the expected value to verify a download.'],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['md5-checksum', 'checksum-calculator'],
  },
  {
    slug: 'md5-checksum',
    opId: 'file.hash',
    params: { algorithm: 'md5' },
    title: 'MD5 checksum calculator',
    description: 'Get the MD5 hash of any file in your browser to check a download. Free and private: files are never uploaded. For security, prefer SHA-256.',
    inputLabel: 'files',
    highlights: ['Produces an MD5SUMS.txt that md5sum -c accepts.', 'MD5 is fine for spotting corrupted downloads but not for security; use SHA-256 for that.'],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['sha256-checksum', 'checksum-calculator'],
  },
  {
    slug: 'file-type-checker',
    opId: 'file.info',
    primary: true,
    title: 'What type of file is this?',
    description: 'Find out what a file really is, whatever its extension says, plus size, dates, image dimensions and PDF details. Runs in your browser; nothing is uploaded.',
    inputLabel: 'files',
    highlights: [
      'Identifies files by their content and flags extensions that lie.',
      'Shows image dimensions, PDF page counts and authors, and ZIP entry counts.',
      'Reveals whether photos contain GPS location.',
    ],
    faq: [PRIVACY_FAQ, BATCH_FAQ],
    related: ['check-photo-location', 'checksum-calculator'],
  },
  {
    slug: 'check-photo-location',
    opId: 'file.info',
    title: 'Check if a photo reveals your location',
    description: 'See whether your photos contain GPS location and camera details before you share them. Checked in your browser: the photos never leave your device.',
    inputLabel: 'photos',
    accept: `${ACCEPT.jpeg},${ACCEPT.heic}`,
    highlights: [
      'Shows camera model, date taken and whether GPS location is embedded, for JPG photos and iPhone HEIC photos.',
      'Then remove it without touching the picture with “Remove EXIF and GPS location from photos”.',
      'For HEIC photos, converting them to JPG leaves the location and camera details out.',
    ],
    faq: [
      PRIVACY_FAQ,
      { q: 'Do social networks remove location?', a: 'Many do, but messaging apps, email and file sharing often keep it. Checking before you send is the safe default.' },
    ],
    related: ['remove-photo-metadata', 'file-type-checker'],
  },
];

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

const BY_SLUG = new Map(LANDINGS.map((l) => [l.slug, l]));

export const landingBySlug = (slug: string): Landing | undefined => BY_SLUG.get(slug);

/** The canonical landing page of an operation. */
export const primaryLanding = (opId: string): Landing | undefined => LANDINGS.find((l) => l.opId === opId && l.primary);

/** Non-primary landings, grouped for the "Popular conversions" directory. */
const MARKETPLACE_SLUGS = new Set(MARKETPLACES.map((m) => m.slug));
export const popularLandings = (): Landing[] => LANDINGS.filter((l) => !l.primary && !MARKETPLACE_SLUGS.has(l.slug));
/** Pages with photo presets for online marketplaces. */
export const marketplaceLandings = (): Landing[] => LANDINGS.filter((l) => MARKETPLACE_SLUGS.has(l.slug));
