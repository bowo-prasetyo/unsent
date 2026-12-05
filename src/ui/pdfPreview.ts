import { tm } from '../i18n/messages';
import type { PDFDocumentProxy } from 'pdfjs-dist';

/**
 * Page previews for PDFs, drawn with PDF.js (Mozilla, Apache-2.0).
 *
 * PDF.js is large (about 1.7 MB with its worker), so it loads only when a
 * PDF is first shown. It is precached for offline use; the fonts and
 * character maps some PDFs need are cached on first use. Previews are a
 * convenience: every PDF tool works without them, so failures here are
 * reported quietly, never thrown at the user.
 *
 * Parsing runs in PDF.js's own worker; drawing a small thumbnail runs on the
 * main thread, one page at a time, only for pages scrolled into view.
 */

type PdfJs = typeof import('pdfjs-dist');

/** Where PDF.js finds its font, character-map and decoder files (copied into the build by vite.config.ts). */
const dataUrl = (dir: string) =>
  new URL(import.meta.env.DEV ? `/node_modules/pdfjs-dist/${dir}/` : `${import.meta.env.BASE_URL}assets/pdfjs/${dir}/`, location.href).href;

let lib: Promise<PdfJs> | null = null;
function pdfjs(): Promise<PdfJs> {
  lib ??= import('pdfjs-dist').then((m) => {
    // Bundled as a module worker from this origin, as the Content-Security-Policy requires.
    m.GlobalWorkerOptions.workerPort = new Worker(new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url), { type: 'module' });
    return m;
  });
  lib.catch(() => (lib = null));
  return lib;
}

interface Entry {
  doc: Promise<PDFDocumentProxy>;
  /** Unloads the document from PDF.js's worker. */
  destroy: () => Promise<void>;
}

/**
 * Drawn pages (object URLs, by "page@width") and page counts, per file.
 * They outlive the parsed document, so file-list thumbnails stay when the
 * document itself is unloaded. They are small (a few KB a page).
 */
const thumbs = new WeakMap<Blob, Map<string, Promise<string>>>();
const counts = new WeakMap<Blob, Promise<number>>();

/** Recently shown documents. A few are kept, so switching steps or tools doesn't reload them. */
const MAX_DOCS = 4;
const docs = new Map<Blob, Entry>();

function entry(blob: Blob): Entry {
  const hit = docs.get(blob);
  if (hit) {
    // Most recently used goes last.
    docs.delete(blob);
    docs.set(blob, hit);
    return hit;
  }
  let destroy = async () => {};
  const doc = (async () => {
    const m = await pdfjs();
    const data = new Uint8Array(await blob.arrayBuffer());
    try {
      const task = m.getDocument({
        data,
        cMapUrl: dataUrl('cmaps'),
        cMapPacked: true,
        standardFontDataUrl: dataUrl('standard_fonts'),
        wasmUrl: dataUrl('wasm'),
        iccUrl: dataUrl('iccs'),
      });
      destroy = () => task.destroy();
      return await task.promise;
    } catch (err) {
      throw new Error(describe(err));
    }
  })();
  const created: Entry = { doc, destroy: () => destroy() };
  docs.set(blob, created);
  while (docs.size > MAX_DOCS) {
    const [oldest, old] = docs.entries().next().value!;
    docs.delete(oldest);
    void release(old);
  }
  return created;
}

async function release(e: Entry) {
  await e.doc.catch(() => {});
  await e.destroy().catch(() => {});
}

function describe(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  if (name === 'PasswordException') return tm('pages.passwordProtected', 'This PDF is password-protected, so its pages can’t be shown.');
  if (name === 'InvalidPDFException') return tm('pages.notPdf', 'This file could not be read as a PDF.');
  return tm('pages.noPreview', 'Page previews are not available for this file.');
}

/**
 * One task at a time: a document is loaded, or a page drawn. Dropping thirty
 * PDFs then loads them one after another instead of all at once, and
 * drawing (main-thread work) never piles up.
 */
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const job = queue.then(task);
  queue = job.catch(() => {});
  return job;
}

/** The number of pages. Rejects with a message fit to show. */
export function pageCount(blob: Blob): Promise<number> {
  let count = counts.get(blob);
  if (!count) {
    count = enqueue(async () => (await entry(blob).doc).numPages);
    counts.set(blob, count);
    count.catch(() => counts.delete(blob));
  }
  return count;
}

/**
 * Draw page `index` (0-based) about `width` CSS pixels wide and return an
 * object URL of the image. Cached per document.
 */
export function thumbnail(blob: Blob, index: number, width: number): Promise<string> {
  let cache = thumbs.get(blob);
  if (!cache) thumbs.set(blob, (cache = new Map()));
  const key = `${index}@${width}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const job = enqueue(() => draw(blob, index, width));
  cache.set(key, job);
  job.catch(() => cache.delete(key));
  return job;
}

async function draw(blob: Blob, index: number, width: number): Promise<string> {
  const doc = await entry(blob).doc;
  const page = await doc.getPage(index + 1);
  try {
    const base = page.getViewport({ scale: 1 });
    const scale = (width * Math.min(2, window.devicePixelRatio || 1)) / base.width;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    await page.render({ canvas, viewport, background: '#ffffff' }).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    canvas.width = canvas.height = 0; // Free the pixels now rather than at garbage collection.
    if (!blob) throw new Error(tm('tools.code.pdfPreview.couldDrawPage', 'Could not draw the page'));
    return URL.createObjectURL(blob);
  } finally {
    page.cleanup();
  }
}
