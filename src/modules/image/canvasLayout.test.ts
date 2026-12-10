import { describe, expect, it } from 'vitest';
import { findContentBox, fitQuality, MAX_CANVAS_SIDE, MIN_QUALITY, parseRatio, planCanvas, type CanvasOptions } from './canvasLayout';

const square: CanvasOptions = { ratio: [1, 1], size: 0, margin: 0, enlarge: false };

describe('parseRatio', () => {
  it('reads w:h', () => {
    expect(parseRatio('1:1')).toEqual([1, 1]);
    expect(parseRatio('16:9')).toEqual([16, 9]);
    expect(parseRatio(' 4:5 ')).toEqual([4, 5]);
  });
  it('refuses anything else', () => {
    for (const t of ['', '1', '0:1', '1:0', 'a:b', '1:1:1', '1.5:1']) expect(parseRatio(t), t).toBeNull();
  });
});

describe('planCanvas', () => {
  it('keeps the photo’s size and grows a square around it', () => {
    expect(planCanvas({ width: 800, height: 600 }, square)).toEqual({ width: 800, height: 800, dx: 0, dy: 100, dw: 800, dh: 600, limited: false });
    expect(planCanvas({ width: 600, height: 800 }, square)).toEqual({ width: 800, height: 800, dx: 100, dy: 0, dw: 600, dh: 800, limited: false });
  });

  it('leaves a square photo as it is', () => {
    expect(planCanvas({ width: 500, height: 500 }, square)).toMatchObject({ width: 500, height: 500, dx: 0, dy: 0, dw: 500, dh: 500 });
  });

  it('scales the photo down to fit the size, never cropping it', () => {
    const p = planCanvas({ width: 4000, height: 3000 }, { ...square, size: 1000 });
    expect(p).toEqual({ width: 1000, height: 1000, dx: 0, dy: 125, dw: 1000, dh: 750, limited: false });
  });

  it('leaves the margin free on every side', () => {
    const p = planCanvas({ width: 3000, height: 3000 }, { ...square, size: 1000, margin: 0.1 });
    expect(p).toEqual({ width: 1000, height: 1000, dx: 100, dy: 100, dw: 800, dh: 800, limited: false });
    // A wide photo is limited by its width; the height is centred.
    const wide = planCanvas({ width: 2000, height: 1000 }, { ...square, size: 1000, margin: 0.05 });
    expect(wide).toMatchObject({ dw: 900, dh: 450, dx: 50, dy: 275 });
    // Without a size, the canvas grows to hold the margin.
    expect(planCanvas({ width: 800, height: 800 }, { ...square, margin: 0.1 })).toMatchObject({ width: 1000, height: 1000, dx: 100, dy: 100, dw: 800, dh: 800 });
  });

  it('enlarges small photos only when asked; otherwise the canvas shrinks to them', () => {
    expect(planCanvas({ width: 400, height: 300 }, { ...square, size: 1000 })).toMatchObject({ width: 400, height: 400, dw: 400, dh: 300 });
    expect(planCanvas({ width: 400, height: 300 }, { ...square, size: 1000, enlarge: true })).toMatchObject({ width: 1000, height: 1000, dw: 1000, dh: 750 });
  });

  it('makes other shapes, the longest side being the size', () => {
    expect(planCanvas({ width: 1000, height: 1000 }, { ...square, ratio: [4, 5], size: 1250, enlarge: true })).toMatchObject({ width: 1000, height: 1250, dw: 1000, dh: 1000, dx: 0, dy: 125 });
    expect(planCanvas({ width: 1000, height: 1000 }, { ...square, ratio: [16, 9], size: 1920, enlarge: true })).toMatchObject({ width: 1920, height: 1080, dw: 1080, dh: 1080, dx: 420, dy: 0 });
    // Without a size: the smallest canvas of that shape around the photo.
    expect(planCanvas({ width: 1000, height: 1000 }, { ...square, ratio: [4, 3] })).toMatchObject({ width: 1333, height: 1000, dw: 1000, dh: 1000 });
  });

  it('keeps the photo inside the canvas whatever the rounding', () => {
    for (const [w, h] of [[1, 1], [1, 9999], [9999, 1], [333, 777], [1001, 999]] as const) {
      for (const ratio of [[1, 1], [4, 5], [16, 9]] as const) {
        for (const margin of [0, 0.05, 0.4]) {
          const p = planCanvas({ width: w, height: h }, { ratio, size: 0, margin, enlarge: false });
          expect(p.dx + p.dw, `${w}x${h} ${ratio} ${margin}`).toBeLessThanOrEqual(p.width);
          expect(p.dy + p.dh).toBeLessThanOrEqual(p.height);
          expect(p.dw).toBeGreaterThanOrEqual(1);
          expect(p.dh).toBeGreaterThanOrEqual(1);
        }
      }
    }
  });

  it('caps the canvas at the largest side browsers draw', () => {
    const p = planCanvas({ width: 16000, height: 1000 }, { ...square, margin: 0.1 });
    expect(p.limited).toBe(true);
    expect(p.width).toBe(MAX_CANVAS_SIDE);
    expect(p.height).toBe(MAX_CANVAS_SIDE);
    expect(p.dw).toBeLessThanOrEqual(MAX_CANVAS_SIDE);
  });

  it('refuses an empty photo', () => {
    expect(() => planCanvas({ width: 0, height: 10 }, square)).toThrow();
  });
});

/** RGBA pixels, every one `bg`, with a rectangle of `fg`. */
function picture(w: number, h: number, bg: number[], fg?: { x: number; y: number; w: number; h: number; c: number[] }) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const inFg = fg && x >= fg.x && x < fg.x + fg.w && y >= fg.y && y < fg.y + fg.h;
      data.set(inFg ? fg.c : bg, (y * w + x) * 4);
    }
  return data;
}

describe('findContentBox', () => {
  const white = [255, 255, 255, 255];
  const red = [200, 20, 20, 255];

  it('finds the subject on a plain border', () => {
    expect(findContentBox(picture(20, 10, white, { x: 3, y: 2, w: 5, h: 4, c: red }), 20, 10)).toEqual({ x: 3, y: 2, width: 5, height: 4 });
  });

  it('treats near-white (JPEG noise) as border, within the tolerance', () => {
    expect(findContentBox(picture(10, 10, [250, 252, 255, 255], { x: 4, y: 4, w: 2, h: 2, c: red }), 10, 10)).toEqual({ x: 4, y: 4, width: 2, height: 2 });
    // A light grey product on white is kept.
    expect(findContentBox(picture(10, 10, white, { x: 1, y: 1, w: 8, h: 8, c: [220, 220, 220, 255] }), 10, 10)).toEqual({ x: 1, y: 1, width: 8, height: 8 });
  });

  it('trims transparent borders', () => {
    expect(findContentBox(picture(10, 10, [0, 0, 0, 0], { x: 2, y: 3, w: 4, h: 5, c: red }), 10, 10)).toEqual({ x: 2, y: 3, width: 4, height: 5 });
  });

  it('keeps the whole picture when the corners differ', () => {
    // The subject touches a corner: there is no plain border all round.
    expect(findContentBox(picture(10, 10, white, { x: 0, y: 0, w: 3, h: 3, c: red }), 10, 10)).toEqual({ x: 0, y: 0, width: 10, height: 10 });
  });

  it('returns null for a picture of one colour', () => {
    expect(findContentBox(picture(8, 8, white), 8, 8)).toBeNull();
  });

  it('handles a one-pixel subject at the edge of the border', () => {
    expect(findContentBox(picture(5, 5, white, { x: 4, y: 2, w: 1, h: 1, c: red }), 5, 5)).toEqual({ x: 4, y: 2, width: 1, height: 1 });
  });
});

describe('fitQuality', () => {
  // A fake encoder whose size grows with quality, like real ones.
  const encoder = (bytesAtFull: number) => {
    const calls: number[] = [];
    const encode = async (q: number) => {
      calls.push(q);
      return { size: Math.round(bytesAtFull * q * q) };
    };
    return { encode, calls };
  };

  it('keeps the quality asked for when the file already fits', async () => {
    const { encode, calls } = encoder(1000);
    const r = await fitQuality(encode, 2000, 0.9);
    expect(r).toMatchObject({ quality: 0.9, fits: true });
    expect(calls).toEqual([0.9]);
  });

  it('finds a high quality that fits, in a few encodes', async () => {
    const { encode, calls } = encoder(1_000_000);
    const r = await fitQuality(encode, 500_000, 0.9);
    expect(r.fits).toBe(true);
    expect(r.result.size).toBeLessThanOrEqual(500_000);
    // √0.5 ≈ 0.707: the answer is close below it.
    expect(r.quality).toBeGreaterThan(0.66);
    expect(r.quality).toBeLessThanOrEqual(0.71);
    expect(calls.length).toBeLessThanOrEqual(7);
  });

  it('gives the smallest attempt when nothing fits', async () => {
    const { encode } = encoder(1_000_000);
    const r = await fitQuality(encode, 1000, 0.9);
    expect(r).toMatchObject({ quality: MIN_QUALITY, fits: false });
  });
});
