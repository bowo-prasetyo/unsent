import { describe, expect, it } from 'vitest';
import { EDGE_MARGIN, markHeight, outlineFor, placeWatermark, TILE_ANGLE } from './watermarkLayout';

const pic = { width: 1000, height: 800 };

describe('placeWatermark', () => {
  it('sizes the mark from the picture’s shorter side', () => {
    expect(markHeight(pic, 5)).toBe(40);
    expect(markHeight({ width: 10, height: 10 }, 1)).toBe(1);
  });

  it('puts one copy in a corner, inside the margin', () => {
    const m = 800 * EDGE_MARGIN;
    const mark = { width: 200, height: 40 };
    expect(placeWatermark(pic, mark, 'bottom-right')).toEqual({ positions: [{ x: 1000 - m - 200, y: 800 - m - 40 }], scale: 1 });
    expect(placeWatermark(pic, mark, 'top-left')).toEqual({ positions: [{ x: m, y: m }], scale: 1 });
    expect(placeWatermark(pic, mark, 'top-right').positions[0]).toEqual({ x: 1000 - m - 200, y: m });
    expect(placeWatermark(pic, mark, 'bottom-left').positions[0]).toEqual({ x: m, y: 800 - m - 40 });
    expect(placeWatermark(pic, mark, 'center').positions[0]).toEqual({ x: 400, y: 380 });
  });

  it('shrinks a mark wider than the picture so it fits', () => {
    const p = placeWatermark(pic, { width: 2000, height: 40 }, 'center');
    const m = 800 * EDGE_MARGIN;
    expect(p.scale).toBeCloseTo((1000 - 2 * m) / 2000);
    expect(p.positions[0]!.x).toBeCloseTo(m);
  });

  it('tiles copies over the whole picture, whatever the rotation', () => {
    const mark = { width: 300, height: 40 };
    const { positions, scale } = placeWatermark(pic, mark, 'tiled');
    expect(scale).toBe(1);
    expect(positions.length).toBeGreaterThan(8);
    // Every point of the picture, rotated into the marks' frame, lies within a step of some copy.
    const cos = Math.cos(-TILE_ANGLE);
    const sin = Math.sin(-TILE_ANGLE);
    for (const [px, py] of [[0, 0], [1000, 0], [0, 800], [1000, 800], [500, 400], [250, 600]] as const) {
      const dx = px - 500;
      const dy = py - 400;
      const rx = dx * cos - dy * sin;
      const ry = dx * sin + dy * cos;
      const nearest = Math.min(...positions.map((p) => Math.hypot(p.x + 150 - rx, p.y + 20 - ry)));
      expect(nearest, `${px},${py}`).toBeLessThan(300);
    }
    // Rows are offset, so copies don't line up in columns.
    const rows = [...new Set(positions.map((p) => p.y))].sort((a, b) => a - b);
    const xsOf = (y: number) => positions.filter((p) => p.y === y).map((p) => p.x);
    expect(xsOf(rows[1]!)).not.toEqual(xsOf(rows[2]!));
  });

  it('keeps the number of tiled copies reasonable for tiny marks', () => {
    const { positions } = placeWatermark({ width: 4000, height: 3000 }, { width: 30, height: 10 }, 'tiled');
    expect(positions.length).toBeLessThan(20000);
  });
});

describe('outlineFor', () => {
  it('outlines light text in dark, and dark text in light', () => {
    expect(outlineFor('#ffffff')).toContain('0, 0, 0');
    expect(outlineFor('#ffd400')).toContain('0, 0, 0');
    expect(outlineFor('#000000')).toContain('255, 255, 255');
    expect(outlineFor('#c81414')).toContain('255, 255, 255');
  });
});
