import { tm, tmn } from '../../i18n/messages';
import { concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState, type PDFDocument, type PDFImage } from 'pdf-lib';
import { throwIfAborted } from '../../core/executor';
import type { ParamValues, RunContext, StudioFile } from '../../core/types';
import { decodeImage } from '../image/decode';
import { readImageSize } from '../image/imageInfo';
import { isExif, readOrientation, readSegments } from '../image/jpegMetadata';
import { placeImage, type LayoutOptions, type PageMargin, type PageOrientation, type PageSize } from './imageLayout';
import { copyInfo, createPdf, loadPdf, savePdf, warnIfLosingFeatures } from './pdfDoc';

/**
 * Images to PDF: one page per image, in the order given.
 *
 * JPEG and PNG files are embedded as they are, without decoding or
 * re-compressing, so photos keep their exact quality and the PDF is about
 * as large as the photos. Phone photos stored sideways are drawn upright
 * from their Exif orientation. Other formats (HEIC, WebP, AVIF, GIF, BMP) are
 * decoded in the browser and embedded as PNG when they have transparency,
 * otherwise as high-quality JPEG.
 */
export async function fromImages(inputs: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const layout = layoutFrom(params);
  const doc = await newDocument();
  let reencoded = 0;
  for (const [i, input] of inputs.entries()) {
    throwIfAborted(ctx.signal);
    if (await addImagePage(doc, input, layout)) reencoded++;
    ctx.progress((i + 1) / inputs.length);
  }
  warnReencoded(reencoded, ctx);
  return [await savePdf(doc, pdfName(params.fileName, 'images.pdf'))];
}

/**
 * Combine into one PDF: PDFs and images in the order given. PDF pages are
 * copied as they are; each image becomes a page, laid out as in Images to
 * PDF. By default image pages take the size of the first PDF's first page,
 * so the result looks like one document. The first PDF's title, author and
 * dates are kept, as in Merge PDFs.
 */
export async function combine(inputs: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const layout = layoutFrom(params);
  const doc = await createPdf();
  let first: PDFDocument | undefined;
  const firstIndex = inputs.findIndex((f) => f.kind === 'pdf');
  if (firstIndex >= 0) {
    first = await loadPdf(inputs[firstIndex]!);
    copyInfo(first, doc);
    if (layout.size === 'pdf') {
      const page = first.getPage(0);
      layout.custom = [page.getWidth(), page.getHeight()];
    }
  } else {
    const now = new Date();
    doc.setCreationDate(now);
    doc.setModificationDate(now);
  }
  let reencoded = 0;
  for (const [i, input] of inputs.entries()) {
    throwIfAborted(ctx.signal);
    if (input.kind === 'pdf') {
      const src = i === firstIndex && first ? first : await loadPdf(input);
      warnIfLosingFeatures(src, input.name, ctx.warn);
      (await doc.copyPages(src, src.getPageIndices())).forEach((p) => doc.addPage(p));
    } else if (await addImagePage(doc, input, layout)) {
      reencoded++;
    }
    ctx.progress((i + 1) / inputs.length);
  }
  warnReencoded(reencoded, ctx);
  return [await savePdf(doc, pdfName(params.fileName, 'combined.pdf'))];
}

const layoutFrom = (params: ParamValues): LayoutOptions => ({
  size: String(params.pageSize) as PageSize,
  orientation: String(params.orientation) as PageOrientation,
  margin: String(params.margin) as PageMargin,
});

async function newDocument(): Promise<PDFDocument> {
  const doc = await createPdf();
  const now = new Date();
  doc.setCreationDate(now);
  doc.setModificationDate(now);
  return doc;
}

function pdfName(value: unknown, fallback: string): string {
  const name = String(value ?? '').trim() || fallback;
  return name.toLowerCase().endsWith('.pdf') ? name : `${name}.pdf`;
}

function warnReencoded(count: number, ctx: RunContext) {
  if (count === 0) return;
  ctx.warn(
    tmn(
      'tools.code.fromImages.reencoded',
      '{{count}} image was converted to embed it (PDF cannot hold HEIC, WebP, AVIF, GIF or BMP directly). JPEG and PNG files are embedded unchanged.',
      '{{count}} images were converted to embed them (PDF cannot hold HEIC, WebP, AVIF, GIF or BMP directly). JPEG and PNG files are embedded unchanged.',
      count,
    ),
  );
}

/** Add one image as a page. Returns whether the image had to be converted. */
async function addImagePage(doc: PDFDocument, input: StudioFile, layout: LayoutOptions): Promise<boolean> {
  const embedded = await embedImage(doc, input);
  const { page: size, matrix } = placeImage(embedded.width, embedded.height, embedded.orientation, layout);
  const page = doc.addPage([size.width, size.height]);
  const name = page.node.newXObject('Image', embedded.image.ref);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix), drawObject(name), popGraphicsState());
  return embedded.reencoded;
}

export interface Embedded {
  image: PDFImage;
  /** Stored pixel size, before Exif orientation. */
  width: number;
  height: number;
  orientation: number;
  reencoded: boolean;
}

/** Embed a picture: JPEG and PNG as they are, other formats decoded and re-encoded. */
export async function embedImage(doc: PDFDocument, input: StudioFile): Promise<Embedded> {
  const bytes = new Uint8Array(await input.blob.arrayBuffer());
  try {
    if (input.kind === 'jpeg') {
      const image = await doc.embedJpg(bytes);
      return { image, ...storedSize(bytes, image), orientation: jpegOrientation(bytes), reencoded: false };
    }
    if (input.kind === 'png') {
      const image = await doc.embedPng(bytes);
      return { image, ...storedSize(bytes, image), orientation: 1, reencoded: false };
    }
  } catch {
    // Unusual encodings pdf-lib can't embed directly (e.g. arithmetic-coded JPEG): decode instead.
  }
  return { ...(await embedDecoded(doc, input)), reencoded: true };
}

const storedSize = (bytes: Uint8Array, image: PDFImage) => readImageSize(bytes) ?? { width: image.width, height: image.height };

function jpegOrientation(bytes: Uint8Array): number {
  try {
    const exif = readSegments(bytes).find(isExif);
    return (exif && readOrientation(exif.bytes)) || 1;
  } catch {
    return 1;
  }
}

/** Decode with the browser (applying Exif orientation) and embed as PNG or JPEG. */
async function embedDecoded(doc: PDFDocument, input: StudioFile): Promise<Omit<Embedded, 'reencoded'>> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
    throw new Error(tm('tools.code.fromImages.needsBrowserConvert', '"{{name}}" needs a browser to convert (OffscreenCanvas is unavailable)', { name: input.name }));
  }
  const bitmap = await decodeImage(input, { imageOrientation: 'from-image' });
  try {
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const c = canvas.getContext('2d');
    if (!c) throw new Error(tm('tools.code.fromImages.couldCreateD', 'Could not create a 2D canvas context'));
    c.drawImage(bitmap, 0, 0);
    const alpha = hasTransparency(c.getImageData(0, 0, width, height).data);
    const blob = await canvas.convertToBlob(alpha ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.92 });
    const encoded = new Uint8Array(await blob.arrayBuffer());
    const image = alpha ? await doc.embedPng(encoded) : await doc.embedJpg(encoded);
    return { image, width, height, orientation: 1 };
  } finally {
    bitmap.close();
  }
}

function hasTransparency(rgba: Uint8ClampedArray): boolean {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i]! < 255) return true;
  return false;
}
