import { tm, tmn } from '../../i18n/messages';
import { throwIfAborted } from '../../core/executor';
import type { ParamValues, RunContext, StudioFile } from '../../core/types';
import { parsePageList } from './pageRanges';
import { baseName } from './pdfDoc';

/**
 * PDF to text, with PDF.js (Mozilla, Apache-2.0): the same library that
 * draws page previews, so nothing new is shipped.
 *
 * PDF.js parses in a worker of its own, started here from the operation's
 * worker: the same file as for previews, so it is downloaded once. Only text
 * is read: nothing is drawn, and a PDF's own JavaScript is never run.
 *
 * Text comes out in the order PDF.js reads it, which follows the PDF's
 * content and keeps columns apart. Lines are rebuilt from PDF.js's line
 * ends and the text's positions; a larger gap between lines than the page's
 * usual line spacing starts a new paragraph (a blank line).
 */

type PdfJs = typeof import('pdfjs-dist');

let lib: Promise<PdfJs> | null = null;
function pdfjs(): Promise<PdfJs> {
  lib ??= import('pdfjs-dist').then((m) => {
    // Bundled as a module worker from this origin, as the Content-Security-Policy requires. (Node, in
    // tests, has no Worker: PDF.js then parses in the same thread.)
    if (typeof Worker !== 'undefined') {
      m.GlobalWorkerOptions.workerPort = new Worker(new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url), { type: 'module' });
    }
    return m;
  });
  lib.catch(() => (lib = null));
  return lib;
}

/**
 * Where PDF.js finds the character maps that Chinese, Japanese and Korean
 * text needs, and the metrics of fonts a PDF names but doesn't embed (copied
 * into the build by vite.config.ts, as for page previews).
 */
export interface PdfJsData {
  /** A folder holding PDF.js's cmaps/, standard_fonts/ and wasm/ folders, ending in "/". */
  base: string;
  /** True when `base` is a URL to fetch from; false for a folder on disk (tests, in Node). */
  fetch: boolean;
}

const defaultData = (): PdfJsData | null =>
  typeof location === 'undefined'
    ? null
    : {
        base: new URL(import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : `${import.meta.env.BASE_URL}assets/pdfjs/`, location.href).href,
        fetch: true,
      };

/** One piece of text on a page, as PDF.js reports it, with what rebuilding lines needs. */
export interface TextRun {
  str: string;
  /** PDF.js found a line end after this text. */
  eol: boolean;
  /** Where the text starts, in points from the left of the page. */
  x: number;
  /** Baseline position, in points from the bottom of the page. */
  y: number;
  /** Width of the text in points. */
  width: number;
  /** Font size in points (0 when unknown). */
  size: number;
}

export type TextLayout = 'lines' | 'paragraphs';

interface Line {
  text: string;
  y: number;
  size: number;
}

/** Characters for ligatures (ﬁ, ﬂ…) that some PDFs store as one glyph. */
const LIGATURES: Record<string, string> = { '\uFB00': 'ff', '\uFB01': 'fi', '\uFB02': 'fl', '\uFB03': 'ffi', '\uFB04': 'ffl', '\uFB05': 'st', '\uFB06': 'st' };

const clean = (s: string) =>
  s
    .replace(/[\uFB00-\uFB06]/g, (c) => LIGATURES[c]!)
    // Control characters other than tabs never belong in text (PDF.js passes NULs through from some fonts).
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    .trim();

/** Scripts written without spaces between words: their lines are joined with nothing between them. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\u3000-\u303F\uFF00-\uFFEF]/u;

/**
 * Split runs into lines: at PDF.js's line ends, where the baseline moves by
 * more than half the text's size, and where text goes back to the left (the
 * next line of another column). Text placed apart on one line, as in a table,
 * gets a space between.
 */
function toLines(runs: readonly TextRun[]): Line[] {
  const lines: Line[] = [];
  let text = '';
  let y = 0;
  let size = 0;
  let right = 0;
  const end = () => {
    const t = clean(text);
    if (t) lines.push({ text: t, y, size });
    text = '';
    size = 0;
  };
  for (const run of runs) {
    const em = Math.max(size, run.size, 1);
    if (text && (Math.abs(run.y - y) > em / 2 || run.x < right - em)) end();
    else if (text && run.x - right > em / 4 && !/\s$/.test(text) && !/^\s/.test(run.str)) text += ' ';
    if (!text) y = run.y;
    text += run.str;
    right = run.x + run.width;
    if (run.str.trim()) size = Math.max(size, run.size);
    if (run.eol) end();
  }
  end();
  return lines;
}

/** The page's usual line spacing: a low quantile of the gaps, so a few paragraph gaps don't raise it. */
const lineSpacing = (gaps: number[]) => {
  const s = [...gaps].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 4)]!;
};

/** Group lines into paragraphs: a gap clearly larger than the page's usual line spacing, a jump up (a new column) or a change of text size starts one. */
function toParagraphs(lines: Line[]): Line[][] {
  const gaps = lines.slice(1).map((l, i) => lines[i]!.y - l.y);
  const usual = gaps.filter((g) => g > 0);
  const pitch = usual.length >= 2 ? lineSpacing(usual) : 0;
  const paragraphs: Line[][] = [];
  lines.forEach((line, i) => {
    if (i === 0) return paragraphs.push([line]);
    const gap = gaps[i - 1]!;
    const size = Math.max(line.size, lines[i - 1]!.size);
    const prev = lines[i - 1]!.size;
    // A heading is usually set larger (or smaller) than the text after it.
    const resized = prev > 0 && line.size > 0 && Math.abs(prev - line.size) > Math.min(prev, line.size) * 0.15;
    const apart = resized || gap < -size || (pitch ? gap > pitch * 1.4 && gap > size * 1.3 : size > 0 && gap > size * 1.8);
    if (apart) paragraphs.push([line]);
    else paragraphs.at(-1)!.push(line);
  });
  return paragraphs;
}

/** Join a paragraph's lines into one: words split by a hyphen at a line end are put back together. */
function joinLines(lines: Line[]): string {
  return lines.reduce((acc, { text }) => {
    if (!acc) return text;
    // A soft hyphen only marks where a word may break.
    if (acc.endsWith('\u00AD')) return acc.slice(0, -1) + text;
    if (/\p{L}-$/u.test(acc) && /^\p{Ll}/u.test(text)) return acc.slice(0, -1) + text;
    if (NO_SPACES.test(acc.at(-1)!) || NO_SPACES.test(text[0]!)) return acc + text;
    return `${acc} ${text}`;
  }, '');
}

/** The text of one page: lines as on the page, or each paragraph on one line, with a blank line between paragraphs. */
export function pageText(runs: readonly TextRun[], layout: TextLayout): string {
  const paragraphs = toParagraphs(toLines(runs));
  return paragraphs.map((p) => (layout === 'paragraphs' ? joinLines(p) : p.map((l) => l.text.replace(/\u00AD$/, '-')).join('\n'))).join('\n\n');
}

/** "3, 5-7" for pages 3, 5, 6 and 7 (1-based). */
export function pageListLabel(pages: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    let j = i;
    while (pages[j + 1] === pages[j]! + 1) j++;
    parts.push(j > i ? `${pages[i]}-${pages[j]}` : String(pages[i]));
    i = j;
  }
  return parts.join(', ');
}

export interface ExtractOptions {
  pages: string;
  layout: TextLayout;
  pageBreaks: 'marker' | 'blank' | 'formfeed';
  data?: PdfJsData | null;
}

/** The text of a PDF and the pages (1-based) that had none. Throws a message fit to show. */
export async function extractText(
  bytes: Uint8Array,
  fileName: string,
  opts: ExtractOptions,
  signal: AbortSignal,
  progress?: (fraction: number) => void,
): Promise<{ text: string; empty: number[]; pageCount: number }> {
  const m = await pdfjs();
  const data = opts.data === undefined ? defaultData() : opts.data;
  const task = m.getDocument({
    data: bytes,
    ...(data && {
      cMapUrl: `${data.base}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${data.base}standard_fonts/`,
      wasmUrl: `${data.base}wasm/`,
      // PDF.js would otherwise read the page's address (document.baseURI), which a worker doesn't have.
      useWorkerFetch: data.fetch,
    }),
    enableXfa: false,
    stopAtErrors: false,
  });
  try {
    let doc;
    try {
      doc = await task.promise;
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'PasswordException') throw new Error(tm('tools.code.pdfText.password', '"{{fileName}}" is password-protected. Remove the password first.', { fileName }));
      throw new Error(tm('tools.code.pdfText.notPdf', '"{{fileName}}" could not be read as a PDF.', { fileName }));
    }
    const indices = parsePageList(opts.pages, doc.numPages);
    const pages: string[] = [];
    const empty: number[] = [];
    for (const [n, index] of indices.entries()) {
      throwIfAborted(signal);
      const page = await doc.getPage(index + 1);
      const content = await page.getTextContent();
      page.cleanup();
      const runs: TextRun[] = [];
      for (const item of content.items) {
        if (!('str' in item)) continue; // Marked-content boundaries.
        const t = item.transform as number[];
        runs.push({ str: item.str, eol: item.hasEOL, x: t[4]!, y: t[5]!, width: item.width, size: item.height || Math.hypot(t[2]!, t[3]!) });
      }
      const text = pageText(runs, opts.layout);
      if (!text) empty.push(index + 1);
      const number = index + 1;
      pages.push(opts.pageBreaks === 'marker' ? `${tm('tools.code.pdfText.pageMarker', '--- Page {{page}} ---', { page: number })}\n\n${text}`.trimEnd() : text);
      progress?.((n + 1) / indices.length);
    }
    const separator = opts.pageBreaks === 'formfeed' ? '\n\f' : '\n\n';
    const text = (opts.pageBreaks === 'blank' ? pages.filter(Boolean) : pages).join(separator).replace(/\n{3,}/g, '\n\n');
    return { text: text.trim() ? `${text.replace(/\s+$/, '')}\n` : '', empty, pageCount: indices.length };
  } finally {
    await task.destroy().catch(() => {});
  }
}

export async function toText(inputs: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const input = inputs[0]!;
  const opts: ExtractOptions = {
    pages: String(params.pages ?? ''),
    layout: params.layout === 'paragraphs' ? 'paragraphs' : 'lines',
    pageBreaks: params.pageBreaks === 'blank' || params.pageBreaks === 'formfeed' ? params.pageBreaks : 'marker',
  };
  const bytes = new Uint8Array(await input.blob.arrayBuffer());
  const { text, empty, pageCount } = await extractText(bytes, input.name, opts, ctx.signal, ctx.progress);
  if (empty.length === pageCount) {
    throw new Error(
      tm(
        'tools.code.pdfText.noText',
        '"{{fileName}}" has no text to extract. Its pages are probably scanned images, and reading text in images (OCR) is not something Unsent can do.',
        { fileName: input.name },
      ),
    );
  }
  if (empty.length) {
    ctx.warn(
      tmn(
        'tools.code.pdfText.emptyPages',
        'Page {{pages}} of "{{fileName}}" has no text: it is probably a scanned image.',
        'Pages {{pages}} of "{{fileName}}" have no text: they are probably scanned images.',
        empty.length,
        { pages: pageListLabel(empty), fileName: input.name },
      ),
    );
  }
  return [{ name: `${baseName(input.name)}.txt`, kind: 'text', blob: new Blob([text], { type: 'text/plain;charset=utf-8' }) }];
}
