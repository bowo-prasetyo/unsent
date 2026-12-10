/**
 * Removing a plain backdrop (image.background): pure pixel code, unit-tested.
 *
 * Product photos for shops are taken on a plain backdrop: a white sheet, a wall,
 * a light box. The backdrop's colours are read from the picture's edges, and the
 * backdrop is what has one of those colours and is connected to an edge. This
 * needs no model download and never invents edges, but it is not "AI" removal:
 * a busy background is detected and the photo is left as it was.
 *
 * Colour difference is the largest difference of the three channels (0–255),
 * so a tolerance of 30 means "no channel more than 30 away".
 */

export interface BackdropOptions {
  /** 0–100 (%): how far a colour may be from the backdrop's and still count as backdrop. */
  tolerance: number;
  /** Also remove backdrop-coloured areas enclosed by the subject, such as inside a mug handle. */
  holes: boolean;
  /** Soft edges, with the backdrop's colour taken out of them. Otherwise every pixel is kept or removed. */
  smooth: boolean;
}

export type BackdropResult =
  | {
      ok: true;
      /** 0–255 per pixel: 0 = backdrop, 255 = subject. Already combined with the picture's own transparency. */
      alpha: Uint8Array;
      /** The share of the picture that is backdrop, 0–1. */
      removed: number;
      /** The backdrop colours found on the edges. */
      colours: [number, number, number][];
    }
  /** not-plain: the edges have no main colour. empty: nothing but backdrop. */
  | { ok: false; reason: 'not-plain' | 'empty' };

/** Share of the edge pixels the backdrop's colours must cover, or the background isn't plain. */
export const MIN_COVERAGE = 0.75;
/** A backdrop colour must cover at least this share of the edges. */
const MIN_COLOUR_SHARE = 0.05;
const MAX_COLOURS = 8;
/** Pixels with less opacity than this are treated as backdrop already. */
const CLEAR = 16;

const diff = (d: ArrayLike<number>, i: number, c: readonly number[]) =>
  Math.max(Math.abs(d[i]! - c[0]!), Math.abs(d[i + 1]! - c[1]!), Math.abs(d[i + 2]! - c[2]!));

/** The indices (pixel numbers) of the outermost ring of pixels. */
function edgePixels(width: number, height: number): number[] {
  const out: number[] = [];
  for (let x = 0; x < width; x++) {
    out.push(x);
    if (height > 1) out.push((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    out.push(y * width);
    if (width > 1) out.push(y * width + width - 1);
  }
  return out;
}

/**
 * The backdrop's colours: edge pixels are grouped greedily (each joins the first
 * group within `limit`), and groups covering at least 5% of the edges are kept.
 * A gradient sweep gives a few groups; a product touching the edge gives a small
 * one, which is dropped. Returns the colours and the share of the edges they cover.
 */
export function backdropColours(data: ArrayLike<number>, width: number, height: number, limit: number): { colours: [number, number, number][]; coverage: number } {
  const edges = edgePixels(width, height);
  const groups: { sum: [number, number, number]; mean: [number, number, number]; count: number }[] = [];
  let clear = 0;
  for (const p of edges) {
    const i = p * 4;
    if (data[i + 3]! < CLEAR) {
      clear++;
      continue;
    }
    let g = groups.find((g) => diff(data, i, g.mean) <= limit);
    if (!g) {
      if (groups.length >= 64) g = groups.reduce((a, b) => (diff(data, i, a.mean) <= diff(data, i, b.mean) ? a : b));
      else groups.push((g = { sum: [0, 0, 0], mean: [data[i]!, data[i + 1]!, data[i + 2]!], count: 0 }));
    }
    g.count++;
    g.sum[0] += data[i]!;
    g.sum[1] += data[i + 1]!;
    g.sum[2] += data[i + 2]!;
    g.mean = [g.sum[0] / g.count, g.sum[1] / g.count, g.sum[2] / g.count];
  }
  const opaque = edges.length - clear;
  // The most common colour is the backdrop. Other common colours join it only if
  // they are near one already in (2× the limit): the steps of a gradient sweep
  // chain together, while a product touching the edge stands apart.
  const common = groups.filter((g) => g.count >= opaque * MIN_COLOUR_SHARE).sort((a, b) => b.count - a.count);
  const kept = common.slice(0, 1);
  for (let grew = true; grew && kept.length < MAX_COLOURS; ) {
    grew = false;
    for (const g of common) {
      // Near one already in, and not far from the main colour: a sweep, not a pattern.
      if (kept.includes(g) || !kept.some((k) => diff(g.mean, 0, k.mean) <= limit * 2) || diff(g.mean, 0, kept[0]!.mean) > limit * 2) continue;
      kept.push(g);
      grew = true;
      if (kept.length >= MAX_COLOURS) break;
    }
  }
  const colours = kept.map((g) => g.mean.map(Math.round) as [number, number, number]);
  let covered = clear;
  for (const p of edges) if (data[p * 4 + 3]! >= CLEAR && colours.some((c) => diff(data, p * 4, c) <= limit)) covered++;
  return { colours, coverage: edges.length ? covered / edges.length : 0 };
}

/** A backdrop busier than this (mean difference between neighbouring pixels) is a pattern, not a backdrop… */
const MIN_TEXTURE = 6;
/** …or than this share of the tolerance. */
const TEXTURE_SHARE = 0.2;

/**
 * How busy the backdrop found is: the mean colour difference between pixels
 * and their right and lower neighbours, both in the backdrop. Camera noise and
 * JPEG on a plain backdrop give a few levels; a carpet or a room give tens.
 */
export function backdropTexture(data: ArrayLike<number>, back: Uint8Array, width: number, height: number): number {
  let sum = 0;
  let count = 0;
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0, p = y * width; x < width - 1; x++, p++) {
      if (!back[p] || data[p * 4 + 3]! < CLEAR) continue;
      const i = p * 4;
      if (back[p + 1]) {
        sum += Math.max(Math.abs(data[i]! - data[i + 4]!), Math.abs(data[i + 1]! - data[i + 5]!), Math.abs(data[i + 2]! - data[i + 6]!));
        count++;
      }
      const j = (p + width) * 4;
      if (back[p + width]) {
        sum += Math.max(Math.abs(data[i]! - data[j]!), Math.abs(data[i + 1]! - data[j + 1]!), Math.abs(data[i + 2]! - data[j + 2]!));
        count++;
      }
    }
  }
  return count ? sum / count : 0;
}

/**
 * Find the backdrop. Steps: the backdrop's colours from the edges; every pixel's
 * distance to the nearest of them; a flood fill from the edges through pixels
 * within the tolerance; optionally enclosed areas of a stricter match; specks
 * left on the backdrop removed; soft alpha on the subject's outline.
 * When `smooth`, the colours of outline pixels are corrected in `data` (the
 * backdrop's colour taken out), so `data` should be a copy the caller owns.
 */
export function findBackdrop(data: Uint8ClampedArray | Uint8Array, width: number, height: number, opts: BackdropOptions): BackdropResult {
  const n = width * height;
  const limit = Math.max(1, Math.round((Math.min(100, Math.max(0, opts.tolerance)) / 100) * 255));
  const { colours, coverage } = backdropColours(data, width, height, limit);
  if (coverage < MIN_COVERAGE) return { ok: false, reason: 'not-plain' };

  // Distance of each pixel to the nearest backdrop colour (0 for transparent pixels).
  const dist = new Uint8Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (data[i + 3]! < CLEAR) continue;
    let best = 255;
    for (const c of colours) {
      const d = diff(data, i, c);
      if (d < best) best = d;
    }
    dist[p] = best;
  }

  // 1 = backdrop. Flood fill (4-connected) from the edges.
  const back = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  const push = (p: number) => {
    back[p] = 1;
    queue[tail++] = p;
  };
  for (const p of edgePixels(width, height)) if (!back[p] && dist[p]! <= limit) push(p);
  const spread = (ok: (q: number) => boolean) => {
    while (head < tail) {
      const p = queue[head++]!;
      const x = p % width;
      if (x > 0 && !back[p - 1] && ok(p - 1)) push(p - 1);
      if (x < width - 1 && !back[p + 1] && ok(p + 1)) push(p + 1);
      if (p >= width && !back[p - width] && ok(p - width)) push(p - width);
      if (p < n - width && !back[p + width] && ok(p + width)) push(p + width);
    }
  };
  spread((q) => dist[q]! <= limit);

  // Areas not reached: groups of pixels connected to each other (state 2 = seen).
  const seen = new Uint8Array(n);
  /** Visit the group around `start` whose pixels pass `inGroup`; returns the queue range holding it. */
  const group = (start: number, inGroup: (q: number) => boolean): [number, number] => {
    let h = 0;
    let t = 0;
    queue[t++] = start;
    seen[start] = 1;
    while (h < t) {
      const p = queue[h++]!;
      const x = p % width;
      const visit = (q: number) => {
        if (!seen[q] && !back[q] && inGroup(q)) {
          seen[q] = 1;
          queue[t++] = q;
        }
      };
      if (x > 0) visit(p - 1);
      if (x < width - 1) visit(p + 1);
      if (p >= width) visit(p - width);
      if (p < n - width) visit(p + width);
    }
    return [0, t];
  };

  if (opts.holes) {
    // Enclosed backdrop: a stricter match, and large enough not to be a highlight.
    const strict = Math.max(1, Math.round(limit / 2));
    const minHole = Math.max(16, Math.round(n * 0.0002));
    for (let p = 0; p < n; p++) {
      if (back[p] || seen[p] || dist[p]! > strict) continue;
      const [, t] = group(p, (q) => dist[q]! <= strict);
      if (t >= minHole) for (let k = 0; k < t; k++) back[queue[k]!] = 1;
    }
    seen.fill(0);
  }

  // Specks on the backdrop (dust, noise): small groups of subject pixels.
  const minSpeck = Math.max(16, Math.round(n * 0.0005));
  for (let p = 0; p < n; p++) {
    if (back[p] || seen[p]) continue;
    const [, t] = group(p, () => true);
    if (t < minSpeck) for (let k = 0; k < t; k++) back[queue[k]!] = 1;
  }

  let removed = 0;
  for (let p = 0; p < n; p++) removed += back[p]!;
  if (removed === n) return { ok: false, reason: 'empty' };
  if (backdropTexture(data, back, width, height) > Math.max(MIN_TEXTURE, limit * TEXTURE_SHARE)) return { ok: false, reason: 'not-plain' };

  const alpha = new Uint8Array(n);
  for (let p = 0; p < n; p++) alpha[p] = back[p] ? 0 : 255;

  if (opts.smooth) {
    // An outline pixel mixes the subject's colour F and the backdrop's B:
    // C = a·F + (1 − a)·B. F is taken from the nearest subject pixel inside the
    // outline (within 2 pixels), a from projecting C − B onto F − B, and the
    // pixel's colour becomes F's estimate, B + (C − B) / a.
    const outline = (p: number) => {
      const x = p % width;
      return (x > 0 && back[p - 1]) || (x < width - 1 && back[p + 1]) || (p >= width && back[p - width]) || (p < n - width && back[p + width]);
    };
    const edge = new Uint8Array(n);
    for (let p = 0; p < n; p++) if (!back[p] && outline(p)) edge[p] = 1;
    for (let p = 0; p < n; p++) {
      if (!edge[p]) continue;
      const i = p * 4;
      let b = colours[0]!;
      for (const c of colours) if (diff(data, i, c) < diff(data, i, b)) b = c;
      const x = p % width;
      const y = (p - x) / width;
      let f = -1;
      let far = -1;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
          const q = yy * width + xx;
          if (back[q] || edge[q]) continue;
          const d = diff(data, q * 4, b);
          if (d > far) {
            far = d;
            f = q;
          }
        }
      }
      if (f < 0) continue;
      let dot = 0;
      let len = 0;
      for (let k = 0; k < 3; k++) {
        const fb = data[f * 4 + k]! - b[k]!;
        dot += (data[i + k]! - b[k]!) * fb;
        len += fb * fb;
      }
      if (len === 0) continue;
      const a = Math.min(1, Math.max(0.2, dot / len));
      if (a > 0.95) continue;
      alpha[p] = Math.round(a * 255);
      for (let k = 0; k < 3; k++) data[i + k] = Math.max(0, Math.min(255, Math.round(b[k]! + (data[i + k]! - b[k]!) / a)));
    }
  }

  // Keep the picture's own transparency.
  for (let p = 0; p < n; p++) {
    const own = data[p * 4 + 3]!;
    if (own < 255) alpha[p] = Math.round((alpha[p]! * own) / 255);
  }
  return { ok: true, alpha, removed: removed / n, colours };
}

/**
 * Write the result into RGBA pixels: the subject over `fill` ([r, g, b]), or
 * over nothing (transparent) when `fill` is null.
 */
export function applyBackdrop(data: Uint8ClampedArray | Uint8Array, alpha: Uint8Array, fill: [number, number, number] | null): void {
  for (let p = 0, i = 0; p < alpha.length; p++, i += 4) {
    const a = alpha[p]!;
    if (!fill) {
      data[i + 3] = a;
      continue;
    }
    for (let k = 0; k < 3; k++) data[i + k] = Math.round((data[i + k]! * a + fill[k]! * (255 - a)) / 255);
    data[i + 3] = 255;
  }
}

/** #rrggbb → [r, g, b]. */
export function hexToRgb(hex: string): [number, number, number] {
  const v = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = v ? parseInt(v[1]!, 16) : 0xffffff;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
