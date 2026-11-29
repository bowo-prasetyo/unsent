import { concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState, type PDFDocument, type PDFImage } from 'pdf-lib';
import { throwIfAborted } from '../../core/executor';
import type { ParamValues, RunContext, StudioFile } from '../../core/types';
import { readImageSize } from '../image/imageInfo';
import { isExif, readOrientation, readSegments } from '../image/jpegMetadata';
import { placeImage, type LayoutOptions, type PageMargin, type PageOrientation, type PageSize } from './imageLayout';
import { createPdf, savePdf } from './pdfDoc';

/**
 * Images to PDF: one page per image, in the order given.
 *
 * JPEG and PNG files are embedded as they are, without decoding or
 * re-compressing, so photos keep their exact quality and the PDF is about
 * as large as the photos. Phone photos stored sideways are drawn upright
 * from their Exif orientation. Other formats (WebP, AVIF, GIF, BMP) are
 * decoded in the browser and embedded as PNG when they have transparency,
 * otherwise as high-quality JPEG.
 */
export async function fromImages(inputs: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const layout: LayoutOptions = {
    size: String(params.pageSize) as PageSize,
    orientation: String(params.orientation) as PageOrientation,
    margin: String(params.margin) as PageMargin,
  };
  const doc = await createPdf();
  const now = new Date();
  doc.setCreationDate(now);
  doc.setModificationDate(now);
  let reencoded = 0;

  for (const [i, input] of inputs.entries()) {
    throwIfAborted(ctx.signal);
    const embedded = await embed(doc, input);
    if (embedded.reencoded) reencoded++;
    const { page: size, matrix } = placeImage(embedded.width, embedded.height, embedded.orientation, layout);
    const page = doc.addPage([size.width, size.height]);
    const name = page.node.newXObject('Image', embedded.image.ref);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix), drawObject(name), popGraphicsState());
    ctx.progress((i + 1) / inputs.length);
  }

  if (reencoded > 0) {
    ctx.warn(
      `${reencoded} image${reencoded === 1 ? ' was' : 's were'} converted to embed ${reencoded === 1 ? 'it' : 'them'} (PDF cannot hold WebP, AVIF, GIF or BMP directly). JPEG and PNG files are embedded unchanged.`,
    );
  }
  const fileName = String(params.fileName).trim() || 'images.pdf';
  return [await savePdf(doc, fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`)];
}

interface Embedded {
  image: PDFImage;
  /** Stored pixel size, before Exif orientation. */
  width: number;
  height: number;
  orientation: number;
  reencoded: boolean;
}

async function embed(doc: PDFDocument, input: StudioFile): Promise<Embedded> {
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
    throw new Error(`"${input.name}" needs a browser to convert (OffscreenCanvas is unavailable)`);
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(input.blob, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`"${input.name}" could not be decoded as an image`);
  }
  try {
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const c = canvas.getContext('2d');
    if (!c) throw new Error('Could not create a 2D canvas context');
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
