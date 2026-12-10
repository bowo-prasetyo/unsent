import { tm } from '../../i18n/messages';
import type { Size } from './geometry';

/**
 * Layout for "Fit on canvas" (image.canvas): where a photo goes on a canvas
 * of a given shape, what plain border to trim first, and the quality that
 * keeps a file under a size limit. Pure functions, tested in Node; the
 * drawing is in canvas.ts.
 */

/** The longest canvas side drawn, as for every other image operation. */
export const MAX_CANVAS_SIDE = 16384;

export interface CanvasOptions {
  /** Width : height, e.g. [1, 1] for a square. */
  ratio: readonly [number, number];
  /** Longest side of the canvas in pixels; 0 = as large as the photo needs. */
  size: number;
  /** Space left on each side, as a fraction of that side (0–0.4). */
  margin: number;
  /** Scale small photos up to fill the canvas; otherwise the canvas shrinks to them. */
  enlarge: boolean;
}

export interface CanvasPlan {
  /** Canvas size. */
  width: number;
  height: number;
  /** Where the photo is drawn, and at what size. */
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  /** True when the canvas would have been larger than MAX_CANVAS_SIDE. */
  limited: boolean;
}

/** "4:5" → [4, 5]; anything else → null. */
export function parseRatio(text: string): [number, number] | null {
  const m = /^(\d{1,3}):(\d{1,3})$/.exec(text.trim());
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  return w > 0 && h > 0 ? [w, h] : null;
}

/**
 * Place a photo (or the part of it kept after trimming) on a canvas of the
 * given shape, centred, with the margin left free on every side.
 *
 * - size 0: the photo keeps its own size and the canvas grows around it.
 * - size > 0: the canvas's longest side is `size`, and the photo is scaled to
 *   fit inside the margins. A photo that would have to be enlarged is left at
 *   its own size unless `enlarge` is set, and the canvas shrinks to it instead,
 *   so small photos never end up as a speck on a large canvas.
 */
export function planCanvas(photo: Size, opts: CanvasOptions): CanvasPlan {
  if (photo.width <= 0 || photo.height <= 0) throw new Error(tm('tools.code.geometry.imageHasPixels', 'Image has no pixels'));
  const [rw, rh] = opts.ratio;
  const r = rw / rh;
  const inner = 1 - 2 * Math.min(Math.max(opts.margin, 0), 0.4);

  // The smallest canvas of this shape that holds the photo at `scale`, margins included.
  const around = (scale: number) => {
    const h = Math.max((photo.height * scale) / inner, (photo.width * scale) / (inner * r));
    return { cw: h * r, ch: h };
  };

  let scale = 1;
  let { cw, ch } = around(1);
  if (opts.size > 0) {
    cw = r >= 1 ? opts.size : opts.size * r;
    ch = r >= 1 ? opts.size / r : opts.size;
    scale = Math.min((inner * cw) / photo.width, (inner * ch) / photo.height);
    if (scale > 1 && !opts.enlarge) {
      scale = 1;
      ({ cw, ch } = around(1));
    }
  }

  let limited = false;
  const longest = Math.max(cw, ch);
  if (longest > MAX_CANVAS_SIDE) {
    const k = MAX_CANVAS_SIDE / longest;
    cw *= k;
    ch *= k;
    scale *= k;
    limited = true;
  }

  const width = Math.max(1, Math.round(cw));
  const height = Math.max(1, Math.round(ch));
  const dw = Math.min(width, Math.max(1, Math.round(photo.width * scale)));
  const dh = Math.min(height, Math.max(1, Math.round(photo.height * scale)));
  return { width, height, dx: Math.floor((width - dw) / 2), dy: Math.floor((height - dh) / 2), dw, dh, limited };
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The part of a picture that isn't plain border: the border colour is the
 * corners' colour when all four corners agree (or are transparent), and a
 * pixel counts as border while every channel is within `tolerance` of it.
 * Returns the whole picture when the corners differ (no plain border), and
 * null when the picture is nothing but border.
 */
export function findContentBox(data: Uint8ClampedArray | Uint8Array, width: number, height: number, tolerance = 24): Box | null {
  const at = (x: number, y: number) => (y * width + x) * 4;
  const corners = [at(0, 0), at(width - 1, 0), at(0, height - 1), at(width - 1, height - 1)];
  const transparent = (i: number) => data[i + 3]! < 16;
  const ref = corners[0]!;
  const allTransparent = corners.every(transparent);
  const same = (i: number, j: number) =>
    Math.abs(data[i]! - data[j]!) <= tolerance &&
    Math.abs(data[i + 1]! - data[j + 1]!) <= tolerance &&
    Math.abs(data[i + 2]! - data[j + 2]!) <= tolerance &&
    Math.abs(data[i + 3]! - data[j + 3]!) <= tolerance;
  if (!allTransparent && !corners.every((c) => same(c, ref))) return { x: 0, y: 0, width, height };
  const isBorder = allTransparent ? transparent : (i: number) => same(i, ref);

  const rowIsBorder = (y: number) => {
    for (let x = 0; x < width; x++) if (!isBorder(at(x, y))) return false;
    return true;
  };
  const colIsBorder = (x: number, top: number, bottom: number) => {
    for (let y = top; y <= bottom; y++) if (!isBorder(at(x, y))) return false;
    return true;
  };
  let top = 0;
  while (top < height && rowIsBorder(top)) top++;
  if (top === height) return null;
  let bottom = height - 1;
  while (bottom > top && rowIsBorder(bottom)) bottom--;
  let left = 0;
  while (left < width && colIsBorder(left, top, bottom)) left++;
  let right = width - 1;
  while (right > left && colIsBorder(right, top, bottom)) right--;
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** The lowest quality tried to meet a size limit: below this, JPEG and WebP look visibly blocky. */
export const MIN_QUALITY = 0.4;

/**
 * The highest quality (up to `start`) whose file fits in `maxBytes`, found by
 * halving the range: at most seven encodes. When even MIN_QUALITY is too big,
 * returns that smallest attempt with `fits: false`.
 */
export async function fitQuality<T extends { size: number }>(
  encode: (quality: number) => Promise<T>,
  maxBytes: number,
  start: number,
): Promise<{ result: T; quality: number; fits: boolean }> {
  const first = await encode(start);
  if (first.size <= maxBytes || start <= MIN_QUALITY) return { result: first, quality: start, fits: first.size <= maxBytes };
  const floor = await encode(MIN_QUALITY);
  if (floor.size > maxBytes) return { result: floor, quality: MIN_QUALITY, fits: false };
  let best = { result: floor, quality: MIN_QUALITY };
  let lo = MIN_QUALITY;
  let hi = start;
  for (let i = 0; i < 5 && hi - lo > 0.02; i++) {
    const q = Math.round(((lo + hi) / 2) * 100) / 100;
    const attempt = await encode(q);
    if (attempt.size <= maxBytes) {
      best = { result: attempt, quality: q };
      lo = q;
    } else {
      hi = q;
    }
  }
  return { ...best, fits: true };
}
