import { tm } from '../../i18n/messages';
import { formatNumber } from '../../i18n/locale';
import { formatBytes } from '../../ui/format';

/** A size limit as it was set, in KB ("1,060 KB"), not rounded to MB. */
const limitText = (bytes: number) => (bytes % 1024 === 0 ? `${formatNumber(bytes / 1024)} KB` : formatBytes(bytes));
import { extensionFor, mimeFor, replaceExtension } from '../../core/detect';
import { throwIfAborted } from '../../core/executor';
import type { EncodableImageKind, RunContext, StudioFile } from '../../core/types';
import { decodeImage } from './decode';
import { downscaleSteps, planResize, type FitMode } from './geometry';
import { dataUrlToBlob } from '../../core/params';
import { markHeight, outlineFor, placeWatermark, TILE_ANGLE, type WatermarkLayout } from './watermarkLayout';
import { findContentBox, fitQuality, MAX_CANVAS_SIDE, planCanvas, type Box, type CanvasOptions } from './canvasLayout';
import { applyBackdrop, findBackdrop, hexToRgb, type BackdropOptions } from './background';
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
  /** How many times its own size an SVG is drawn at, when there is no resize. */
  scale?: number;
  /** Fit on canvas (image.canvas): the photo, centred on a canvas of this shape. Replaces `resize`. */
  canvas?: CanvasOptions & {
    /** Trim a plain border around the photo first. */
    trim: boolean;
    /** Leave the canvas transparent instead of filling it with `background` (not JPEG). */
    transparent: boolean;
  };
  /** Lower the quality until the file is at most this many bytes (not PNG). 0 or absent = no limit. */
  maxBytes?: number;
  /** Add a watermark (image.watermark), after any resizing. */
  watermark?: Watermark;
  /** Remove a plain backdrop (image.background): fill it with a colour, or null for transparent. */
  backdrop?: BackdropOptions & { fill: string | null };
}

export interface Watermark {
  kind: 'text' | 'logo';
  text: string;
  /** The logo, as a data: URL (image settings keep pictures that way). */
  logo: string;
  layout: WatermarkLayout;
  /** Height as a percentage of the picture's shorter side. */
  size: number;
  /** 0..1 */
  opacity: number;
  /** Text colour, #rrggbb. */
  colour: string;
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

  const bitmap =
    input.kind === 'svg'
      ? await drawSvg(input, job, ctx)
      : await decodeImage(input, {
          imageOrientation: 'from-image',
          colorSpaceConversion: keepColorSpace ? 'none' : 'default',
        });
  throwIfAborted(ctx.signal);

  try {
    const canvas = job.canvas ? drawOnCanvas(bitmap, job, job.canvas, ctx) : drawResized(bitmap, job, input, ctx);
    if (job.backdrop) removeBackdrop(canvas, job.backdrop, ctx);
    if (job.watermark) await drawWatermark(canvas, job.watermark);

    const finish = async (quality: number): Promise<Blob> => {
      const blob = await encode(canvas, job.format, quality, job.encoder, ctx);
      if (!carryMeta) return blob;
      const bytes = injectMetadata(new Uint8Array(await blob.arrayBuffer()), sourceMeta);
      return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' });
    };
    let blob: Blob;
    if (job.maxBytes && job.maxBytes > 0 && job.format !== 'png') {
      const fitted = await fitQuality(finish, job.maxBytes, job.quality);
      blob = fitted.result;
      if (!fitted.fits) {
        ctx.warn(tm('tools.code.canvas.tooLarge', 'Some images are larger than {{size}} even at the lowest quality tried. Choose a smaller size, or WebP.', { size: limitText(job.maxBytes) }));
      } else if (fitted.quality < job.quality) {
        ctx.warn(tm('tools.code.canvas.qualityLowered', 'Some images were saved at a lower quality to stay under {{size}}.', { size: limitText(job.maxBytes) }));
      }
    } else {
      if (job.maxBytes && job.maxBytes > 0 && job.format === 'png') {
        ctx.warn(tm('tools.code.canvas.pngNoLimit', 'PNG files have no quality setting, so the size limit was not applied. Choose JPEG or WebP to keep files under a size.'));
      }
      blob = await finish(job.quality);
    }

    if (carryMeta) {
      // Carried by finish().
    } else if (job.metadata === 'keep' && sourceMeta && hasMetadata(sourceMeta) && job.format !== 'jpeg') {
      ctx.warn(tm('tools.code.canvas.exifColourProfile', 'EXIF and colour-profile metadata cannot be carried into {{format}} yet; it was removed.', { format: job.format.toUpperCase() }));
    } else if (job.metadata === 'keep' && input.kind !== 'jpeg' && input.kind !== 'svg' && input.kind !== job.format) {
      ctx.warn(tm('tools.code.canvas.metadataFilesPreserved', 'Metadata from {{format}} files is not preserved yet.', { format: input.kind.toUpperCase() }));
    }

    const name = replaceExtension(input.name, extensionFor(job.format));
    return { name, kind: job.format, blob };
  } finally {
    bitmap.close();
  }
}

/** Resize (or keep the size), stepping down in halves for quality. */
function drawResized(bitmap: ImageBitmap, job: ImageJob, input: StudioFile, ctx: RunContext): OffscreenCanvas {
  // An SVG is already drawn at the size asked for; "enlarge" only lets rounding pass.
  const plan = job.resize
    ? planResize({ width: bitmap.width, height: bitmap.height }, job.resize, job.resize.fit, job.resize.enlarge || input.kind === 'svg')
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
  return canvas;
}

/** Draw `box` of `source` at dw × dh, stepping down in halves for quality. */
function scaled(source: CanvasImageSource, box: Box, dw: number, dh: number, ctx: RunContext): CanvasImageSource {
  let src = source;
  let { x: sx, y: sy, width: sw, height: sh } = box;
  if (sx === 0 && sy === 0 && sw === dw && sh === dh) return source;
  for (const step of downscaleSteps({ width: sw, height: sh }, { width: dw, height: dh })) {
    const canvas = new OffscreenCanvas(step.width, step.height);
    context(canvas).drawImage(src, sx, sy, sw, sh, 0, 0, step.width, step.height);
    src = canvas;
    sx = 0;
    sy = 0;
    sw = step.width;
    sh = step.height;
    throwIfAborted(ctx.signal);
  }
  return src;
}

/** Fit on canvas: trim a plain border if asked, then centre the photo on a canvas of the chosen shape. */
function drawOnCanvas(bitmap: ImageBitmap, job: ImageJob, opts: NonNullable<ImageJob['canvas']>, ctx: RunContext): OffscreenCanvas {
  let box: Box = { x: 0, y: 0, width: bitmap.width, height: bitmap.height };
  if (opts.trim) {
    const probe = new OffscreenCanvas(bitmap.width, bitmap.height);
    const c = context(probe);
    c.drawImage(bitmap, 0, 0);
    const found = findContentBox(c.getImageData(0, 0, bitmap.width, bitmap.height).data, bitmap.width, bitmap.height);
    if (found) box = found;
    else ctx.warn(tm('tools.code.canvas.blank', 'Some images are a single plain colour, so there was nothing to trim.'));
    throwIfAborted(ctx.signal);
  }
  const plan = planCanvas(box, opts);
  if (plan.limited) ctx.warn(tm('tools.code.canvas.limited', 'Some canvases would have been larger than {{max}} pixels on a side, so they were made smaller.', { max: formatNumber(MAX_CANVAS_SIDE) }));
  const photo = scaled(bitmap, box, plan.dw, plan.dh, ctx);
  const canvas = new OffscreenCanvas(plan.width, plan.height);
  const c = context(canvas);
  if (!opts.transparent || job.format === 'jpeg') {
    c.fillStyle = job.background;
    c.fillRect(0, 0, plan.width, plan.height);
  }
  const fromBox = photo === bitmap ? box : { x: 0, y: 0, width: plan.dw, height: plan.dh };
  c.drawImage(photo, fromBox.x, fromBox.y, fromBox.width, fromBox.height, plan.dx, plan.dy, plan.dw, plan.dh);
  return canvas;
}

/** Replace a plain backdrop with a colour or with transparency. Photos without one are left as they were, with a warning. */
function removeBackdrop(canvas: OffscreenCanvas, opts: NonNullable<ImageJob['backdrop']>, ctx: RunContext): void {
  const c = context(canvas);
  const image = c.getImageData(0, 0, canvas.width, canvas.height);
  const found = findBackdrop(image.data, canvas.width, canvas.height, opts);
  throwIfAborted(ctx.signal);
  if (!found.ok) {
    ctx.warn(
      found.reason === 'not-plain'
        ? tm('tools.code.background.notPlain', 'Some photos don’t have a plain background, so they were left as they were. This tool works on photos taken against a plain backdrop, such as a white sheet or wall.')
        : tm('tools.code.background.empty', 'Some pictures are all background colour, so they were left as they were.'),
    );
    return;
  }
  if (found.removed < 0.01) ctx.warn(tm('tools.code.background.little', 'Little or no background was found around some photos. Check them, or raise the tolerance.'));
  applyBackdrop(image.data, found.alpha, opts.fill ? hexToRgb(opts.fill) : null);
  c.putImageData(image, 0, 0);
}

/** Draw a text or logo watermark onto a finished picture. */
async function drawWatermark(canvas: OffscreenCanvas, wm: Watermark): Promise<void> {
  const c = context(canvas);
  const picture = { width: canvas.width, height: canvas.height };
  const h = markHeight(picture, wm.size);
  const logo = wm.kind === 'logo' ? await createImageBitmap(dataUrlToBlob(wm.logo)) : null;
  try {
    const font = (px: number) => `bold ${px}px sans-serif`;
    const text = wm.text.trim();
    let width: number;
    if (logo) {
      width = (logo.width * h) / logo.height;
    } else {
      c.font = font(h);
      width = c.measureText(text).width;
    }
    const place = placeWatermark(picture, { width, height: h }, wm.layout);
    const draw = (x: number, y: number) => {
      const s = place.scale;
      if (logo) {
        c.drawImage(logo, x, y, width * s, h * s);
        return;
      }
      c.font = font(h * s);
      c.textBaseline = 'middle';
      c.lineJoin = 'round';
      c.lineWidth = Math.max(1, h * s * 0.08);
      c.strokeStyle = outlineFor(wm.colour);
      c.fillStyle = wm.colour;
      c.strokeText(text, x, y + (h * s) / 2);
      c.fillText(text, x, y + (h * s) / 2);
    };
    c.save();
    c.globalAlpha = wm.opacity;
    if (wm.layout === 'tiled') {
      c.translate(picture.width / 2, picture.height / 2);
      c.rotate(TILE_ANGLE);
    }
    for (const p of place.positions) draw(p.x, p.y);
    c.restore();
  } finally {
    logo?.close();
  }
}

/**
 * Draw an SVG into a bitmap at the size the job asks for, so it stays sharp
 * at any size (svgRender.ts says why the page draws it).
 */
async function drawSvg(input: StudioFile, job: ImageJob, ctx: RunContext): Promise<ImageBitmap> {
  const { decodeSvg, svgAtSize, svgDrawPlan, svgHasExternalReferences, svgSize, MAX_SVG_SIDE } = await import('./svg');
  const { renderSvg } = await import('./svgRender');
  const text = decodeSvg(new Uint8Array(await input.blob.arrayBuffer()));
  const size = svgSize(text);
  if (!size) throw new Error(tm('tools.code.svg.notSvg', '"{{name}}" could not be read as an SVG image', { name: input.name }));
  if (size.assumed) ctx.warn(tm('tools.code.svg.noSize', 'Some SVGs say nothing about their size, so they were drawn at 300 × 150 pixels, as browsers do. Use Resize images to choose a size.'));
  const plan = svgDrawPlan(size, job.scale ?? 1, job.resize);
  if (plan.limited) ctx.warn(tm('tools.code.svg.limited', 'Some SVGs would have been larger than {{max}} pixels on a side, so they were drawn at that size.', { max: formatNumber(MAX_SVG_SIDE) }));
  if (svgHasExternalReferences(text)) ctx.warn(tm('tools.code.svg.external', 'Some SVGs use images, fonts or stylesheets from other files or websites. Those are not loaded, so they are missing from the result.'));
  return renderSvg(svgAtSize(text, plan.width, plan.height, plan.stretch), plan.width, plan.height);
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
