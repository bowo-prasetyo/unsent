import type { Size } from './geometry';

/**
 * Where a watermark goes (image.watermark): in a corner or the centre, or
 * tiled across the whole picture at an angle. Pure functions, tested in
 * Node; the drawing is in canvas.ts.
 */

export type WatermarkLayout = 'tiled' | 'center' | 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
export const WATERMARK_LAYOUTS: readonly WatermarkLayout[] = ['tiled', 'center', 'bottom-right', 'bottom-left', 'top-right', 'top-left'];

/** Tiled watermarks rise from left to right at this angle, so they can't be cropped away along a straight edge. */
export const TILE_ANGLE = -Math.PI / 6;

/** Space between a corner watermark and the picture's edges, as a fraction of its shorter side. */
export const EDGE_MARGIN = 0.03;

/** The watermark's height for a size given as a percentage of the picture's shorter side. */
export const markHeight = (picture: Size, sizePercent: number) => Math.max(1, (Math.min(picture.width, picture.height) * sizePercent) / 100);

export interface Placement {
  /** Top-left corner of each copy. For tiled marks, relative to the picture's centre, before rotating by TILE_ANGLE. */
  positions: { x: number; y: number }[];
  /** Scale to apply to the mark so it fits (1 unless it was wider than the picture). */
  scale: number;
}

/**
 * Place a mark of size `mark` on `picture`.
 * - A corner or the centre: one copy, scaled down if it is wider or taller
 *   than the picture less its margins.
 * - Tiled: copies in rows, each row shifted by half a step so that they don't
 *   line up in columns, covering the whole picture once rotated about its
 *   centre. Gaps are proportional to the mark's height.
 */
export function placeWatermark(picture: Size, mark: Size, layout: WatermarkLayout): Placement {
  const m = Math.min(picture.width, picture.height) * EDGE_MARGIN;
  if (layout === 'tiled') {
    // The diagonal covers the picture whatever the rotation.
    const reach = Math.hypot(picture.width, picture.height) / 2;
    const scale = Math.min(1, (reach * 2) / mark.width);
    const w = mark.width * scale;
    const h = mark.height * scale;
    const stepX = w + Math.max(h * 2, w * 0.25);
    const stepY = h * 3.5;
    const positions: Placement['positions'] = [];
    const rows = Math.ceil(reach / stepY) + 1;
    const cols = Math.ceil(reach / stepX) + 2;
    for (let r = -rows; r <= rows; r++) {
      const shift = (r & 1) * (stepX / 2);
      for (let c = -cols; c <= cols; c++) {
        const cx = c * stepX + shift;
        const cy = r * stepY;
        // Skip copies wholly outside the circle that holds the rotated picture.
        if (Math.hypot(Math.max(0, Math.abs(cx) - w / 2), Math.max(0, Math.abs(cy) - h / 2)) > reach) continue;
        positions.push({ x: cx - w / 2, y: cy - h / 2 });
      }
    }
    return { positions, scale };
  }

  const scale = Math.min(1, (picture.width - 2 * m) / mark.width, (picture.height - 2 * m) / mark.height);
  const w = mark.width * scale;
  const h = mark.height * scale;
  const x = layout === 'center' ? (picture.width - w) / 2 : layout.endsWith('left') ? m : picture.width - m - w;
  const y = layout === 'center' ? (picture.height - h) / 2 : layout.startsWith('top') ? m : picture.height - m - h;
  return { positions: [{ x, y }], scale: Math.max(scale, 0.01) };
}

/** A dark outline for light text and a light one for dark text, so it shows on any photo. */
export function outlineFor(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 140 ? 'rgba(0, 0, 0, 0.55)' : 'rgba(255, 255, 255, 0.55)';
}
