import { tm } from '../../i18n/messages';
import { extensionFor, mimeFor, replaceExtension } from '../../core/detect';
import { throwIfAborted } from '../../core/executor';
import type { EncodableImageKind, RunContext, StudioFile } from '../../core/types';
import { decodeImage } from './decode';
import { downscaleSteps, planResize, type FitMode } from './geometry';
import { extractMetadata, hasMetadata, injectMetadata, readSegments, isExif, isIcc } from './jpegMetadata';

/**
 * Canvas-based image processing. Runs in a Web Worker via OffscreenCanvas
 * and createImageBitmap, so nothing blocks the UI.
 *
 * This is the "good enough everywhere" backend. A WASM codec backend
 * (mozjpeg/oxipng/libwebp/libavif) is planned for better compression and
 * AVIF output; see docs/SPEC.md.
 */

export interface ImageJob {
  resize?: { width: number; height: number; fit: FitMode; enlarge: boolean };
  format: EncodableImageKind;
  /** 0..1, ignored for PNG. */
  quality: number;
  /** Fill colour for formats without transparency (JPEG). */
  background: string;
  metadata: 'keep' | 'strip';
  /** browser: fast built-in canvas encoders. wasm: MozJPEG/libwebp/OxiPNG/libavif, smaller files. */
  encoder: 'browser' | 'wasm';
}

const hasDom = (): boolean => typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined';

async function encodeWithWasm(canvas: OffscreenCanvas, format: EncodableImageKind, quality: number): Promise<Blob> {
  const { encodeWasm } = await import('./codecs');
  const pixels = context(canvas).getImageData(0, 0, canvas.width, canvas.height);
  const bytes = await encodeWasm(format, pixels, quality);
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeFor(format) });
}

async function encode(canvas: OffscreenCanvas, format: EncodableImageKind, quality: number, encoder: ImageJob['encoder'], ctx: RunContext): Promise<Blob> {
  // AVIF has no canvas encoder anywhere. For WebP, browsers that can write it already use
  // libwebp, so WASM gives the same size, only slower (measured: identical bytes-per-image in
  // Chromium); it is only used where the browser can't write WebP (Safari).
  if (format === 'avif' || (encoder === 'wasm' && format !== 'webp')) return encodeWithWasm(canvas, format, quality);
  const type = mimeFor(format);
  const blob = await canvas.convertToBlob({ type, quality: format === 'png' ? undefined : quality });
  // Browsers that cannot encode a type (e.g. Safari and WebP) silently return PNG instead.
  if (blob.type !== type) {
    ctx.warn(tm('tools.code.canvas.browserWriteItself', 'This browser cannot write {{format}} itself, so the WebAssembly encoder was used.', { format: format.toUpperCase() }));
    return encodeWithWasm(canvas, format, quality);
  }
  return blob;
}

function context(canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(tm('tools.code.canvas.couldCreateD', 'Could not create a 2D canvas context'));
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

export async function processImage(input: StudioFile, job: ImageJob, ctx: RunContext): Promise<StudioFile> {
  if (!hasDom()) throw new Error(tm('tools.code.canvas.imageProcessingNeeds', 'Image processing needs a browser (OffscreenCanvas is unavailable)'));

  const sourceBytes = input.kind === 'jpeg' ? new Uint8Array(await input.blob.arrayBuffer()) : undefined;
  const sourceMeta = sourceBytes ? safeExtract(sourceBytes) : undefined;
  const carryMeta = job.metadata === 'keep' && job.format === 'jpeg' && sourceMeta !== undefined && hasMetadata(sourceMeta);
  // When we re-attach the source ICC profile, the pixels must stay in that
  // colour space; otherwise convert to sRGB, which is what untagged output means.
  const keepColorSpace = carryMeta && sourceMeta.icc.length > 0;

  const bitmap = await decodeImage(input, {
    imageOrientation: 'from-image',
    colorSpaceConversion: keepColorSpace ? 'none' : 'default',
  });
  throwIfAborted(ctx.signal);

  try {
    const plan = job.resize
      ? planResize({ width: bitmap.width, height: bitmap.height }, job.resize, job.resize.fit, job.resize.enlarge)
      : { width: bitmap.width, height: bitmap.height, sx: 0, sy: 0, sw: bitmap.width, sh: bitmap.height };

    // Crop first (cover mode), then step down in halves for quality.
    let source: CanvasImageSource = bitmap;
    let sw = plan.sw;
    let sh = plan.sh;
    let sx = plan.sx;
    let sy = plan.sy;
    const steps = downscaleSteps({ width: Math.round(sw), height: Math.round(sh) }, plan);
    let canvas!: OffscreenCanvas;
    for (const [i, step] of steps.entries()) {
      const isLast = i === steps.length - 1;
      canvas = new OffscreenCanvas(step.width, step.height);
      const c = context(canvas);
      if (isLast && job.format === 'jpeg') {
        c.fillStyle = job.background;
        c.fillRect(0, 0, step.width, step.height);
      }
      c.drawImage(source, sx, sy, sw, sh, 0, 0, step.width, step.height);
      source = canvas;
      sx = 0;
      sy = 0;
      sw = step.width;
      sh = step.height;
      throwIfAborted(ctx.signal);
    }

    let blob = await encode(canvas, job.format, job.quality, job.encoder, ctx);

    if (carryMeta) {
      const bytes = injectMetadata(new Uint8Array(await blob.arrayBuffer()), sourceMeta);
      blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' });
    } else if (job.metadata === 'keep' && sourceMeta && hasMetadata(sourceMeta) && job.format !== 'jpeg') {
      ctx.warn(tm('tools.code.canvas.exifColourProfile', 'EXIF and colour-profile metadata cannot be carried into {{format}} yet; it was removed.', { format: job.format.toUpperCase() }));
    } else if (job.metadata === 'keep' && input.kind !== 'jpeg' && input.kind !== job.format) {
      ctx.warn(tm('tools.code.canvas.metadataFilesPreserved', 'Metadata from {{format}} files is not preserved yet.', { format: input.kind.toUpperCase() }));
    }

    const name = replaceExtension(input.name, extensionFor(job.format));
    return { name, kind: job.format, blob };
  } finally {
    bitmap.close();
  }
}

function safeExtract(bytes: Uint8Array) {
  try {
    return extractMetadata(bytes);
  } catch {
    return undefined;
  }
}

/** True when a JPEG has metadata segments; used by inspection and tests. */
export function jpegHasMetadata(bytes: Uint8Array): boolean {
  return readSegments(bytes).some((s) => isExif(s) || isIcc(s));
}
