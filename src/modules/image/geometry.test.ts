import { describe, expect, it } from 'vitest';
import { downscaleSteps, planResize } from './geometry';

const src = { width: 4000, height: 3000 };

describe('planResize', () => {
  it('contain fits inside the box and keeps aspect ratio', () => {
    expect(planResize(src, { width: 1920, height: 1080 }, 'contain', false)).toMatchObject({ width: 1440, height: 1080, sw: 4000, sh: 3000 });
  });

  it('cover fills the box and crops the centre', () => {
    const p = planResize(src, { width: 1920, height: 1080 }, 'cover', false);
    expect(p).toMatchObject({ width: 1920, height: 1080, sx: 0, sw: 4000 });
    expect(p.sh).toBeCloseTo(2250);
    expect(p.sy).toBeCloseTo(375);
  });

  it('fill stretches', () => {
    expect(planResize(src, { width: 100, height: 100 }, 'fill', false)).toMatchObject({ width: 100, height: 100 });
  });

  it('0 means auto for that side', () => {
    expect(planResize(src, { width: 800, height: 0 }, 'cover', false)).toMatchObject({ width: 800, height: 600 });
    expect(planResize(src, { width: 0, height: 300 }, 'fill', false)).toMatchObject({ width: 400, height: 300 });
    expect(planResize(src, { width: 0, height: 0 }, 'contain', false)).toMatchObject({ width: 4000, height: 3000 });
  });

  it('does not enlarge unless asked', () => {
    const small = { width: 200, height: 100 };
    expect(planResize(small, { width: 1920, height: 1080 }, 'contain', false)).toMatchObject({ width: 200, height: 100 });
    expect(planResize(small, { width: 1920, height: 1080 }, 'contain', true)).toMatchObject({ width: 1920, height: 960 });
    expect(planResize(small, { width: 1920, height: 1080 }, 'fill', false)).toMatchObject({ width: 200, height: 100 });
    // cover without enlarging: crop to the box aspect but stay at source scale
    expect(planResize(small, { width: 100, height: 100 }, 'cover', false)).toMatchObject({ width: 100, height: 100, sx: 50, sw: 100 });
  });

  it('never produces a zero-sized image', () => {
    expect(planResize({ width: 10000, height: 1 }, { width: 100, height: 100 }, 'contain', false)).toMatchObject({ width: 100, height: 1 });
  });
});

describe('downscaleSteps', () => {
  it('halves until within 2x of the target', () => {
    expect(downscaleSteps({ width: 4000, height: 3000 }, { width: 400, height: 300 })).toEqual([
      { width: 2000, height: 1500 },
      { width: 1000, height: 750 },
      { width: 500, height: 375 },
      { width: 400, height: 300 },
    ]);
  });
  it('is a single step for small reductions or enlargements', () => {
    expect(downscaleSteps({ width: 100, height: 100 }, { width: 80, height: 80 })).toEqual([{ width: 80, height: 80 }]);
    expect(downscaleSteps({ width: 100, height: 100 }, { width: 300, height: 300 })).toEqual([{ width: 300, height: 300 }]);
  });
});
