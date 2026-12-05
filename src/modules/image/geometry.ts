import { tm } from '../../i18n/messages';
export type FitMode = 'contain' | 'cover' | 'fill';

export interface Size {
  width: number;
  height: number;
}

export interface ResizePlan {
  /** Output canvas size. */
  width: number;
  height: number;
  /** Source rectangle to sample (cover mode crops the centre). */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Work out output dimensions. A target of 0 means "auto" for that side.
 *
 * - contain: scale to fit inside the box, keep aspect ratio (no padding)
 * - cover:   fill the box exactly, keep aspect ratio, crop the overflow
 * - fill:    stretch to the box exactly
 *
 * Unless `enlarge` is set, images smaller than the box are left as they are.
 */
export function planResize(src: Size, target: Size, fit: FitMode, enlarge: boolean): ResizePlan {
  if (src.width <= 0 || src.height <= 0) throw new Error(tm('tools.code.geometry.imageHasPixels', 'Image has no pixels'));
  const full = { sx: 0, sy: 0, sw: src.width, sh: src.height };
  let tw = target.width;
  let th = target.height;
  if (tw <= 0 && th <= 0) return { width: src.width, height: src.height, ...full };

  // A single specified side always scales proportionally.
  if (tw <= 0) tw = (src.width * th) / src.height;
  if (th <= 0) th = (src.height * tw) / src.width;
  const singleSide = target.width <= 0 || target.height <= 0;

  if (fit === 'fill' && !singleSide) {
    const w = enlarge ? tw : Math.min(tw, src.width);
    const h = enlarge ? th : Math.min(th, src.height);
    return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)), ...full };
  }

  if (fit === 'cover' && !singleSide) {
    let scale = Math.max(tw / src.width, th / src.height);
    if (!enlarge && scale > 1) scale = 1;
    // Output is the box, unless we refused to enlarge, in which case it's clipped to the source.
    const width = Math.max(1, Math.round(Math.min(tw, src.width * scale)));
    const height = Math.max(1, Math.round(Math.min(th, src.height * scale)));
    const sw = width / scale;
    const sh = height / scale;
    return { width, height, sx: (src.width - sw) / 2, sy: (src.height - sh) / 2, sw, sh };
  }

  let scale = Math.min(tw / src.width, th / src.height);
  if (!enlarge && scale > 1) scale = 1;
  return {
    width: Math.max(1, Math.round(src.width * scale)),
    height: Math.max(1, Math.round(src.height * scale)),
    ...full,
  };
}

/**
 * Halving steps for high-quality downscaling. Browsers' single-pass
 * bilinear filtering aliases badly below 50%, so we shrink by at most 2x per
 * pass. Returns the intermediate sizes, ending with the target.
 */
export function downscaleSteps(from: Size, to: Size): Size[] {
  const steps: Size[] = [];
  let w = from.width;
  let h = from.height;
  while (w / 2 > to.width && h / 2 > to.height) {
    w = Math.round(w / 2);
    h = Math.round(h / 2);
    steps.push({ width: w, height: h });
  }
  steps.push({ width: to.width, height: to.height });
  return steps;
}
