import { describe, expect, it } from 'vitest';
import { apply, MARGINS, PAGE_SIZES, placeImage, POINTS_PER_PIXEL } from './imageLayout';

const fit = { size: 'image', orientation: 'auto', margin: 'none' } as const;

describe('placeImage', () => {
  it('makes the page the size of the image at 96 pixels per inch', () => {
    const { page, matrix } = placeImage(800, 600, 1, fit);
    expect(page).toEqual({ width: 600, height: 450 });
    expect(matrix).toEqual([600, 0, 0, 450, 0, 0]);
  });

  it('fits and centres the image inside the margins of an A4 page', () => {
    const { page, matrix } = placeImage(1000, 1000, 1, { size: 'a4', orientation: 'portrait', margin: 'small' });
    const [w, h] = PAGE_SIZES.a4;
    expect(page).toEqual({ width: w, height: h });
    const side = w - 2 * MARGINS.small;
    // Square image: as wide as the printable area, centred vertically.
    expect(matrix[0]).toBeCloseTo(side, 2);
    expect(matrix[3]).toBeCloseTo(side, 2);
    expect(matrix[4]).toBeCloseTo(MARGINS.small, 2);
    expect(matrix[5]).toBeCloseTo((h - side) / 2, 2);
  });

  it('enlarges small images to fill the page', () => {
    const { matrix } = placeImage(10, 20, 1, { size: 'letter', orientation: 'portrait', margin: 'none' });
    expect(matrix[3]).toBeCloseTo(792, 2); // height-limited
    expect(matrix[0]).toBeCloseTo(396, 2);
  });

  it('turns the page to landscape for wide images when orientation is automatic', () => {
    const { page } = placeImage(3000, 2000, 1, { size: 'a4', orientation: 'auto', margin: 'none' });
    expect(page.width).toBeGreaterThan(page.height);
    const forced = placeImage(3000, 2000, 1, { size: 'a4', orientation: 'portrait', margin: 'none' });
    expect(forced.page.width).toBeLessThan(forced.page.height);
  });

  it('decides landscape from the upright image, after Exif rotation', () => {
    // A phone photo stored 4000×3000 but tagged "rotate 90°" is upright portrait.
    const { page } = placeImage(4000, 3000, 6, { size: 'a4', orientation: 'auto', margin: 'none' });
    expect(page.width).toBeLessThan(page.height);
    const asImage = placeImage(4000, 3000, 6, fit);
    expect(asImage.page).toEqual({ width: 3000 * POINTS_PER_PIXEL, height: 4000 * POINTS_PER_PIXEL });
  });

  // Where the stored image's corners land: (u, v) with v = 1 at the top row.
  const corners = (o: number) => {
    const { matrix } = placeImage(2, 1, o, fit); // stored 2 wide, 1 tall
    return { topLeft: apply(matrix, 0, 1), topRight: apply(matrix, 1, 1), bottomLeft: apply(matrix, 0, 0) };
  };

  it.each([
    // [orientation, page size, where the stored top-left, top-right and bottom-left corners end up]
    [1, [1.5, 0.75], { topLeft: [0, 0.75], topRight: [1.5, 0.75], bottomLeft: [0, 0] }],
    [2, [1.5, 0.75], { topLeft: [1.5, 0.75], topRight: [0, 0.75], bottomLeft: [1.5, 0] }],
    [3, [1.5, 0.75], { topLeft: [1.5, 0], topRight: [0, 0], bottomLeft: [1.5, 0.75] }],
    [4, [1.5, 0.75], { topLeft: [0, 0], topRight: [1.5, 0], bottomLeft: [0, 0.75] }],
    // 90° clockwise: the stored top row becomes the right-hand column, read top to bottom.
    [6, [0.75, 1.5], { topLeft: [0.75, 1.5], topRight: [0.75, 0], bottomLeft: [0, 1.5] }],
    // 90° counter-clockwise: the stored top row becomes the left-hand column, read bottom to top.
    [8, [0.75, 1.5], { topLeft: [0, 0], topRight: [0, 1.5], bottomLeft: [0.75, 0] }],
    [5, [0.75, 1.5], { topLeft: [0, 1.5], topRight: [0, 0], bottomLeft: [0.75, 1.5] }],
    [7, [0.75, 1.5], { topLeft: [0.75, 0], topRight: [0.75, 1.5], bottomLeft: [0, 0] }],
  ] as const)('draws Exif orientation %i upright', (o, [w, h], expected) => {
    expect(placeImage(2, 1, o, fit).page).toEqual({ width: w, height: h });
    expect(corners(o)).toEqual(expected);
  });

  it('treats unknown orientations as upright and rejects empty images', () => {
    expect(placeImage(4, 2, 0, fit).matrix).toEqual(placeImage(4, 2, 1, fit).matrix);
    expect(() => placeImage(0, 10, 1, fit)).toThrow(/no size/);
  });
});
