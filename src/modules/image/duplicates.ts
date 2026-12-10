/**
 * Finding duplicate photos: the parts that need no browser, so they can be
 * tested on their own. findDuplicates.ts decodes the photos and calls these.
 *
 * Each photo gets a fingerprint:
 * - a SHA-256 of its bytes, so identical files always match;
 * - a perceptual signature, as pHash takes: the picture shrunk to 32 × 32
 *   grey levels, and its lowest 8 × 8 frequencies (a discrete cosine
 *   transform) but the average. Resizing, recompressing or changing the
 *   format barely moves these. pHash keeps one bit per frequency, "above the
 *   median"; the frequencies themselves are compared here (their
 *   correlation, 1 for the same shapes), because the bits of frequencies
 *   near the median flip from one copy to the next;
 * - its average colour, which the grey signature cannot see (a black-and-white
 *   copy is not the same photo), and which alone tells plain pictures apart:
 *   their frequencies are all near zero, so their signature means nothing;
 * - its shape, since a cropped or stretched picture is not a copy.
 */

/** Side of the grey picture the signature is taken from. */
export const GRID = 32;
/** Frequencies in a signature: the 8 × 8 lowest, without the average (0, 0). */
export const SIGNATURE_SIZE = 63;

export type Match = 'exact' | 'same' | 'similar';

/**
 * How close two photos must be to be copies, for each match setting: the
 * correlation of their signatures, the largest difference in average colour
 * (0–255), and in shape (log of the ratio of their aspect ratios).
 * Calibrated in duplicates.test.ts on real photos.
 */
export const TOLERANCE: Record<Exclude<Match, 'exact'>, { likeness: number; colour: number; shape: number }> = {
  // The same picture, resized, recompressed or converted.
  same: { likeness: 0.98, colour: 10, shape: 0.02 },
  // Also near-identical shots, such as a burst or a retake from the same spot.
  similar: { likeness: 0.8, colour: 28, shape: 0.05 },
};

export interface Fingerprint {
  /** SHA-256 of the file, in hex. */
  sha256: string;
  /** The perceptual signature, of length 1; null when the picture could not be decoded: it then matches identical files only. */
  signature: Float32Array | null;
  /** Average colour, 0–255 per channel, transparent areas counted as white. */
  colour: readonly [number, number, number];
  /** True for a picture of (nearly) one colour, whose signature means nothing. */
  flat: boolean;
  /** Size in pixels, upright. 0 when unknown. */
  width: number;
  height: number;
  /** File size in bytes. */
  bytes: number;
}

/**
 * Shrink RGBA pixels to GRID × GRID grey levels by averaging each cell's
 * pixels, with transparency over white; also return the average colour.
 */
export function greyGrid(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): { grey: Float64Array; colour: [number, number, number] } {
  const grey = new Float64Array(GRID * GRID);
  const total = [0, 0, 0];
  for (let gy = 0; gy < GRID; gy++) {
    const y0 = Math.floor((gy * height) / GRID);
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * height) / GRID));
    for (let gx = 0; gx < GRID; gx++) {
      const x0 = Math.floor((gx * width) / GRID);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * width) / GRID));
      let r = 0;
      let g = 0;
      let b = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * width + x) * 4;
          const a = rgba[i + 3]! / 255;
          r += rgba[i]! * a + 255 * (1 - a);
          g += rgba[i + 1]! * a + 255 * (1 - a);
          b += rgba[i + 2]! * a + 255 * (1 - a);
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      // ITU-R BT.601 luma.
      grey[gy * GRID + gx] = (0.299 * r + 0.587 * g + 0.114 * b) / n;
      total[0]! += r / n;
      total[1]! += g / n;
      total[2]! += b / n;
    }
  }
  const cells = GRID * GRID;
  return { grey, colour: [total[0]! / cells, total[1]! / cells, total[2]! / cells] };
}

/** cos((2x + 1)uπ / 2N) for u < 8, x < GRID. */
const COS: Float64Array[] = Array.from({ length: 8 }, (_, u) => Float64Array.from({ length: GRID }, (_, x) => Math.cos(((2 * x + 1) * u * Math.PI) / (2 * GRID))));

/** Below this, the picture's frequencies are noise: it is (nearly) one colour. */
const FLAT_ENERGY = 2;

/** The perceptual signature of a GRID × GRID grey picture, and whether the picture is flat. */
export function perceptualSignature(grey: Float64Array): { signature: Float32Array; flat: boolean } {
  // Rows first: row[y][u] = Σx grey[y][x]·cos(x, u).
  const rows = new Float64Array(GRID * 8);
  for (let y = 0; y < GRID; y++) {
    for (let u = 0; u < 8; u++) {
      let s = 0;
      const c = COS[u]!;
      for (let x = 0; x < GRID; x++) s += grey[y * GRID + x]! * c[x]!;
      rows[y * 8 + u] = s;
    }
  }
  const coefficients: number[] = [];
  let peak = 0;
  for (let v = 0; v < 8; v++) {
    const c = COS[v]!;
    for (let u = 0; u < 8; u++) {
      if (u === 0 && v === 0) continue;
      let s = 0;
      for (let y = 0; y < GRID; y++) s += rows[y * 8 + u]! * c[y]!;
      // Normalised so that the threshold reads in grey levels whatever GRID is.
      s /= GRID * GRID;
      coefficients.push(s);
      peak = Math.max(peak, Math.abs(s));
    }
  }
  // Scaled to length 1, so that comparing two is one dot product.
  const norm = Math.hypot(...coefficients) || 1;
  return { signature: Float32Array.from(coefficients, (c) => c / norm), flat: peak < FLAT_ENERGY };
}

/**
 * How alike two signatures are: their correlation, from −1 to 1 (1 for the
 * same shapes of light and dark). Signatures have length 1, so it is their
 * dot product: this runs for every pair of photos.
 */
export function likeness(a: Float32Array, b: Float32Array): number {
  let ab = 0;
  for (let i = 0; i < a.length; i++) ab += a[i]! * b[i]!;
  return ab;
}

/** How close two photos are: 'exact' for identical files, else the closest match setting they meet, or null. */
export function compare(a: Fingerprint, b: Fingerprint): Match | null {
  if (a.sha256 === b.sha256) return 'exact';
  if (!a.signature || !b.signature || a.flat !== b.flat) return null;
  // Cheapest first, with nothing allocated: this runs for every pair of photos.
  const loose = TOLERANCE.similar;
  const colour = Math.max(Math.abs(a.colour[0] - b.colour[0]), Math.abs(a.colour[1] - b.colour[1]), Math.abs(a.colour[2] - b.colour[2]));
  if (colour > loose.colour) return null;
  const known = a.width && a.height && b.width && b.height;
  const shape = known ? Math.abs(Math.log((a.width * b.height) / (a.height * b.width))) : 0;
  // Small pictures round their sides: allow a pixel either way.
  const rounding = known ? 2 / Math.min(a.width, a.height, b.width, b.height) : 0;
  if (shape > loose.shape + rounding) return null;
  const alike = a.flat ? 1 : likeness(a.signature, b.signature);
  for (const m of ['same', 'similar'] as const) {
    const t = TOLERANCE[m];
    if (alike >= t.likeness && colour <= t.colour && shape <= t.shape + rounding) return m;
  }
  return null;
}

const RANK: Record<Match, number> = { exact: 0, same: 1, similar: 2 };
/** Whether a match counts under a setting: 'similar' also takes 'same' and 'exact'. */
export const within = (found: Match, setting: Match): boolean => RANK[found] <= RANK[setting];

export type Prefer = 'largest' | 'first';

export interface Group {
  /** Indexes into the photos, in their order; `keep` is one of them. */
  members: number[];
  keep: number;
}

/**
 * Put photos that match each other (directly, or through another copy) in
 * groups of two or more, and choose the one to keep in each: the one with
 * the most pixels, then the largest file, then the first; or the first.
 */
export function groupDuplicates(prints: readonly Fingerprint[], setting: Match, prefer: Prefer): Group[] {
  const parent = prints.map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  for (let i = 0; i < prints.length; i++) {
    for (let j = i + 1; j < prints.length; j++) {
      const found = compare(prints[i]!, prints[j]!);
      if (found && within(found, setting)) {
        const a = root(i);
        const b = root(j);
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
      }
    }
  }
  const byRoot = new Map<number, number[]>();
  prints.forEach((_, i) => {
    const r = root(i);
    byRoot.set(r, [...(byRoot.get(r) ?? []), i]);
  });
  const better = (a: number, b: number) => {
    if (prefer === 'first') return a < b;
    const pa = prints[a]!.width * prints[a]!.height;
    const pb = prints[b]!.width * prints[b]!.height;
    if (pa !== pb) return pa > pb;
    if (prints[a]!.bytes !== prints[b]!.bytes) return prints[a]!.bytes > prints[b]!.bytes;
    return a < b;
  };
  return [...byRoot.values()]
    .filter((members) => members.length > 1)
    .map((members) => ({ members, keep: members.reduce((best, i) => (better(i, best) ? i : best)) }));
}
