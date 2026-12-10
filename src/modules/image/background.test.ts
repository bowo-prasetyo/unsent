import { describe, expect, it } from 'vitest';
import { applyBackdrop, backdropColours, findBackdrop, hexToRgb, type BackdropOptions } from './background';

type Paint = (x: number, y: number) => [number, number, number, number];

const W = 100;
const H = 80;

function draw(paint: Paint, width = W, height = H): Uint8ClampedArray {
  const px = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) px.set(paint(x, y), (y * width + x) * 4);
  return px;
}

/** ± amount per channel, as JPEG compression and camera noise add. Seeded. */
function noisy(px: Uint8ClampedArray, amount: number, seed = 11): Uint8ClampedArray {
  for (let i = 0; i < px.length; i++) {
    if (i % 4 === 3) continue;
    seed = (seed * 16807) % 2147483647;
    px[i] = px[i]! + ((seed % (2 * amount + 1)) - amount);
  }
  return px;
}

const WHITE: [number, number, number, number] = [250, 250, 248, 255];
const RED: [number, number, number, number] = [190, 30, 40, 255];
const inBox = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
/** A red box, 40 × 40, on a white backdrop. */
const boxOnWhite: Paint = (x, y) => (inBox(x, y, 30, 20, 70, 60) ? RED : WHITE);

const opts: BackdropOptions = { tolerance: 12, holes: false, smooth: false };
const at = (x: number, y: number, width = W) => y * width + x;

function run(px: Uint8ClampedArray, o: Partial<BackdropOptions> = {}, width = W, height = H) {
  const r = findBackdrop(px, width, height, { ...opts, ...o });
  if (!r.ok) throw new Error(r.reason);
  return r;
}
const subject = (alpha: Uint8Array) => alpha.reduce((n, a) => n + (a > 0 ? 1 : 0), 0);

describe('backdropColours', () => {
  it('finds the backdrop colour, and ignores a product touching the edge', () => {
    // The box reaches the bottom edge: 40 of the 356 edge pixels.
    const px = draw((x, y) => (inBox(x, y, 30, 20, 70, 80) ? RED : WHITE));
    const { colours, coverage } = backdropColours(px, W, H, 30);
    expect(colours).toEqual([[250, 250, 248]]);
    expect(coverage).toBeCloseTo(1 - 40 / 356, 3);
  });

  it('finds a light-to-grey sweep as a few colours that cover the edges', () => {
    const px = draw((_x, y) => {
      const v = Math.round(250 - (y / H) * 70);
      return [v, v, v, 255];
    });
    const { colours, coverage } = backdropColours(px, W, H, 30);
    expect(colours.length).toBeGreaterThan(1);
    expect(coverage).toBe(1);
  });
});

describe('findBackdrop', () => {
  it('removes a white backdrop and keeps the product, through JPEG-like noise', () => {
    const r = run(noisy(draw(boxOnWhite), 5));
    expect(r.alpha[at(0, 0)]).toBe(0);
    expect(r.alpha[at(50, 40)]).toBe(255);
    expect(subject(r.alpha)).toBe(40 * 40);
    expect(r.removed).toBeCloseTo(1 - 1600 / 8000, 5);
    expect(r.colours).toHaveLength(1);
  });

  it('removes a backdrop with a gradient, as a paper sweep has', () => {
    const px = draw((x, y) => {
      if (inBox(x, y, 30, 20, 70, 60)) return RED;
      const v = Math.round(252 - (y / H) * 60);
      return [v, v, v - 2, 255];
    });
    expect(subject(run(px).alpha)).toBe(1600);
  });

  it('keeps a product that touches the edge of the photo', () => {
    const px = draw((x, y) => (inBox(x, y, 30, 20, 70, 80) ? RED : WHITE));
    expect(subject(run(px).alpha)).toBe(40 * 60);
  });

  it('keeps a light product with a darker outline, such as a white mug', () => {
    // An off-white body inside a grey outline: the outline stops the fill.
    const px = draw((x, y) => {
      if (!inBox(x, y, 30, 20, 70, 60)) return WHITE;
      return inBox(x, y, 32, 22, 68, 58) ? [245, 245, 245, 255] : [120, 120, 120, 255];
    });
    expect(subject(run(px).alpha)).toBe(1600);
  });

  it('leaves the backdrop inside a gap unless asked, and then removes it', () => {
    // A ring: the white inside is backdrop seen through a mug handle.
    const ring: Paint = (x, y) => (inBox(x, y, 30, 20, 70, 60) && !inBox(x, y, 40, 30, 60, 50) ? RED : WHITE);
    expect(subject(run(draw(ring)).alpha)).toBe(1600);
    expect(subject(run(draw(ring), { holes: true }).alpha)).toBe(1600 - 400);
  });

  it('a gap is matched more strictly than the backdrop around the product', () => {
    // Inside: a light grey 20 away, within the tolerance (30) but not half of it.
    const ring: Paint = (x, y) => (inBox(x, y, 30, 20, 70, 60) ? (inBox(x, y, 40, 30, 60, 50) ? [230, 230, 228, 255] : RED) : WHITE);
    expect(subject(run(draw(ring), { holes: true }).alpha)).toBe(1600);
  });

  it('removes specks of dust on the backdrop', () => {
    const px = draw((x, y) => (inBox(x, y, 30, 20, 70, 60) || inBox(x, y, 5, 5, 7, 7) ? RED : WHITE));
    expect(subject(run(px).alpha)).toBe(1600);
  });

  it('refuses a busy background and an empty picture', () => {
    let seed = 3;
    const rnd = () => (seed = (seed * 16807) % 2147483647) % 256;
    const busy = draw(() => [rnd(), rnd(), rnd(), 255]);
    expect(findBackdrop(busy, W, H, opts)).toEqual({ ok: false, reason: 'not-plain' });
    expect(findBackdrop(draw(() => WHITE), W, H, opts)).toEqual({ ok: false, reason: 'empty' });
  });

  it('refuses a fine pattern even when its colours are within the tolerance, such as a carpet or fabric', () => {
    const px = draw((x, y) => (inBox(x, y, 30, 20, 70, 60) ? RED : (x + y) % 2 ? WHITE : [228, 226, 224, 255]));
    expect(findBackdrop(px, W, H, opts)).toEqual({ ok: false, reason: 'not-plain' });
  });

  it('refuses a photo whose edges are mostly not one plain colour', () => {
    // The left half of the picture is a wall, the right half a door: neither is most of the edge.
    const px = draw((x, y) => (inBox(x, y, 30, 20, 70, 60) ? RED : x < 50 ? WHITE : [90, 60, 40, 255]));
    expect(findBackdrop(px, W, H, opts)).toEqual({ ok: false, reason: 'not-plain' });
  });

  it('a higher tolerance removes a soft shadow, a lower one keeps it', () => {
    // A grey shadow (35 darker) beside the box.
    const px = draw((x, y) => (inBox(x, y, 30, 20, 70, 60) ? RED : inBox(x, y, 70, 25, 80, 60) ? [215, 215, 213, 255] : WHITE));
    expect(subject(run(px, { tolerance: 12 }).alpha)).toBe(1600 + 350);
    expect(subject(run(px, { tolerance: 16 }).alpha)).toBe(1600);
  });

  it('smooth edges: an outline pixel that mixes product and backdrop is partly see-through, with the backdrop’s colour taken out', () => {
    // A column of half-red, half-white pixels at the box's left edge.
    const half = (c: number, b: number) => Math.round((c + b) / 2);
    const mixed: [number, number, number, number] = [half(190, 250), half(30, 250), half(40, 248), 255];
    const px = draw((x, y) => (inBox(x, y, 30, 20, 70, 60) ? RED : x === 29 && y >= 20 && y < 60 ? mixed : WHITE));
    const r = run(px, { smooth: true });
    // Half and half: half see-through, and the product's own colour recovered.
    expect(r.alpha[at(29, 40)]! / 255).toBeCloseTo(0.5, 1);
    const i = at(29, 40) * 4;
    for (let k = 0; k < 3; k++) expect(Math.abs(px[i + k]! - RED[k]!)).toBeLessThanOrEqual(2);
    // Inside pixels are untouched and opaque.
    expect(r.alpha[at(50, 40)]).toBe(255);
    expect(Array.from(px.slice(at(50, 40) * 4, at(50, 40) * 4 + 4))).toEqual(RED);
    // Without smoothing, every pixel is kept or removed.
    expect(new Set(run(draw((x, y) => (inBox(x, y, 30, 20, 70, 60) ? RED : x === 29 && y >= 20 && y < 60 ? mixed : WHITE))).alpha)).toEqual(new Set([0, 255]));
  });

  it('a picture that is already transparent around the subject keeps its transparency', () => {
    const px = draw((x, y) => (inBox(x, y, 30, 20, 70, 60) ? RED : [0, 0, 0, 0]));
    const r = run(px);
    expect(r.alpha[at(0, 0)]).toBe(0);
    expect(subject(r.alpha)).toBe(1600);
  });
});

describe('applyBackdrop', () => {
  it('fills with a colour, or leaves the backdrop transparent', () => {
    const px = new Uint8ClampedArray([100, 100, 100, 255, 200, 0, 0, 255, 0, 0, 200, 255]);
    const alpha = new Uint8Array([0, 255, 128]);
    const filled = new Uint8ClampedArray(px);
    applyBackdrop(filled, alpha, [255, 255, 255]);
    expect(Array.from(filled)).toEqual([255, 255, 255, 255, 200, 0, 0, 255, 127, 127, 227, 255]);
    const clear = new Uint8ClampedArray(px);
    applyBackdrop(clear, alpha, null);
    expect(Array.from(clear)).toEqual([100, 100, 100, 0, 200, 0, 0, 255, 0, 0, 200, 128]);
  });

  it('reads hex colours', () => {
    expect(hexToRgb('#FFFFFF')).toEqual([255, 255, 255]);
    expect(hexToRgb('#1a2b3c')).toEqual([26, 43, 60]);
  });
});
