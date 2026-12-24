import { tm } from '../../i18n/messages';
/**
 * Page layout for "Images to PDF": where an image goes on its page, and the
 * transformation that draws it upright. Pure math, so it is unit-tested
 * without a browser.
 *
 * Units are PDF points (1/72 inch).
 */

/** 'pdf': the size of the first PDF's first page, when combining PDFs and images (given as `custom`). */
export type PageSize = 'image' | 'a4' | 'letter' | 'pdf';
export type PageOrientation = 'auto' | 'portrait' | 'landscape';
export type PageMargin = 'none' | 'small' | 'large';

export interface LayoutOptions {
  size: PageSize;
  orientation: PageOrientation;
  margin: PageMargin;
  /** Page width and height in points for size 'pdf'; A4 is used without it. */
  custom?: readonly [number, number];
}

/** Portrait sizes in points. */
export const PAGE_SIZES = {
  a4: [595.28, 841.89],
  letter: [612, 792],
} as const;

const MM = 72 / 25.4;
export const MARGINS: Record<PageMargin, number> = { none: 0, small: 10 * MM, large: 20 * MM };

/**
 * Images without a print size are placed at 96 pixels per inch, the CSS
 * reference resolution, so a 1200-pixel-wide screenshot becomes a 12.5-inch page.
 */
export const POINTS_PER_PIXEL = 72 / 96;

/** Whether an Exif orientation swaps width and height (the 90° and 270° cases). */
export const swapsAxes = (orientation: number): boolean => orientation >= 5 && orientation <= 8;

/** PDF transformation matrix [a b c d e f]: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = [number, number, number, number, number, number];

export interface Placement {
  /** Page size in points. */
  page: { width: number; height: number };
  /**
   * Maps the image's unit square (as stored, before Exif orientation) onto the
   * page, so the image appears upright, scaled to fit and centred.
   */
  matrix: Matrix;
}

/**
 * For each Exif orientation (1-8): the stored image's unit coordinates (u, v),
 * with v = 1 at its top row, expressed in the upright image's unit
 * coordinates (s, t). Each row is [s = a·u + b·v + c, t = d·u + e·v + f].
 */
const ORIENT: Record<number, [number, number, number, number, number, number]> = {
  1: [1, 0, 0, 0, 1, 0],
  2: [-1, 0, 1, 0, 1, 0], // mirrored left-right
  3: [-1, 0, 1, 0, -1, 1], // rotated 180°
  4: [1, 0, 0, 0, -1, 1], // mirrored top-bottom
  5: [0, -1, 1, -1, 0, 1], // transposed
  6: [0, 1, 0, -1, 0, 1], // rotated 90° clockwise to display
  7: [0, 1, 0, 1, 0, 0], // transversed
  8: [0, -1, 1, 1, 0, 0], // rotated 90° counter-clockwise to display
};

/**
 * Lay out one image of `width`×`height` stored pixels with the given Exif
 * orientation (1 when unknown).
 */
export function placeImage(width: number, height: number, orientation: number, opts: LayoutOptions): Placement {
  if (!(width > 0 && height > 0)) throw new Error(tm('tools.code.imageLayout.imageHasSize', 'The image has no size'));
  const o = ORIENT[orientation] ? orientation : 1;
  // Upright size in points.
  const uw = (swapsAxes(o) ? height : width) * POINTS_PER_PIXEL;
  const uh = (swapsAxes(o) ? width : height) * POINTS_PER_PIXEL;

  let pageW: number;
  let pageH: number;
  let box: { x: number; y: number; w: number; h: number };
  if (opts.size === 'image') {
    pageW = uw;
    pageH = uh;
    box = { x: 0, y: 0, w: uw, h: uh };
  } else {
    const [w0, h0] = opts.size === 'pdf' ? (opts.custom ?? PAGE_SIZES.a4) : PAGE_SIZES[opts.size];
    // As a portrait size; orientation below decides which way round.
    const pw = Math.min(w0, h0);
    const ph = Math.max(w0, h0);
    const landscape = opts.orientation === 'landscape' || (opts.orientation === 'auto' && uw > uh);
    pageW = landscape ? ph : pw;
    pageH = landscape ? pw : ph;
    const m = MARGINS[opts.margin];
    // Scale to fit the area inside the margins, keeping the aspect ratio, and centre.
    const scale = Math.min((pageW - 2 * m) / uw, (pageH - 2 * m) / uh);
    const w = uw * scale;
    const h = uh * scale;
    box = { x: (pageW - w) / 2, y: (pageH - h) / 2, w, h };
  }

  return { page: { width: pageW, height: pageH }, matrix: boxMatrix(o, box) };
}

/**
 * The matrix that draws a stored image (its unit square, before Exif
 * orientation) upright into `box`, in points on the page.
 */
export function boxMatrix(orientation: number, box: { x: number; y: number; w: number; h: number }): Matrix {
  const [sa, sb, sc, ta, tb, tc] = ORIENT[orientation] ?? ORIENT[1]!;
  // x = box.x + box.w·s, y = box.y + box.h·t, with s and t linear in (u, v).
  const matrix: Matrix = [box.w * sa, box.h * ta, box.w * sb, box.h * tb, box.x + box.w * sc, box.y + box.h * tc];
  return matrix.map(clean) as Matrix;
}

/** Avoid "-0" and float dust like 1e-14 in the content stream. */
const clean = (n: number) => {
  const r = Math.round(n * 1000) / 1000;
  return r === 0 ? 0 : r;
};

/** Apply a matrix to a point; used by tests to check where the image's corners land. */
export function apply(m: Matrix, x: number, y: number): [number, number] {
  return [clean(m[0] * x + m[2] * y + m[4]), clean(m[1] * x + m[3] * y + m[5])];
}
