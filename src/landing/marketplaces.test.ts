import { describe, expect, it } from 'vitest';
import { landingBySlug } from './landings';
import { MARKETPLACES, marketplaceParams, marketplacePixels } from './marketplaces';

/** How long the figures may go unchecked: marketplaces change their rules. */
const RECHECK_AFTER_DAYS = 365;

describe('marketplace presets', () => {
  it('each has its landing page, presetting Fit on canvas', () => {
    for (const m of MARKETPLACES) {
      const l = landingBySlug(m.slug);
      expect(l?.opId, m.slug).toBe('image.canvas');
      expect(l?.params).toEqual(marketplaceParams(m));
      expect(l?.title).toBe(m.title);
    }
  });

  it('make JPEGs of their shape, with sensible sizes and limits', () => {
    for (const m of MARKETPLACES) {
      const p = marketplaceParams(m);
      expect(p).toMatchObject({ ratio: m.ratio ?? '1:1', format: 'jpeg', enlarge: true, metadata: 'strip' });
      expect(m.size, m.name).toBeGreaterThanOrEqual(1000);
      expect(m.size, m.name).toBeLessThanOrEqual(2048);
      expect(m.maxKB === 0 || m.maxKB >= 1024, m.name).toBe(true);
    }
  });

  it('give the pictures’ size in pixels, as Fit on canvas makes them', () => {
    const by = (slug: string) => MARKETPLACES.find((m) => m.slug === slug)!;
    expect(marketplacePixels(by('shopee-product-image-size'))).toEqual({ width: 1280, height: 1280 });
    expect(marketplacePixels(by('shopee-3-4-product-photo-size'))).toEqual({ width: 960, height: 1280 });
    expect(landingBySlug('shopee-3-4-product-photo-size')?.description).toContain('3:4 portrait 960 × 1280 px JPEG under 2 MB');
    expect(landingBySlug('lazada-product-image-size')?.description).toContain('square 1200 × 1200 px JPEG under 2 MB');
  });

  it('keep Shopee and Lazada photos within their own pages’ limits', () => {
    for (const m of MARKETPLACES.filter((x) => x.name === 'Shopee')) {
      const { width, height } = marketplacePixels(m);
      expect(Math.min(width, height), m.slug).toBeGreaterThanOrEqual(500);
      expect(Math.max(width, height), m.slug).toBeLessThanOrEqual(1280);
      expect(m.maxKB, m.slug).toBeLessThanOrEqual(2048);
    }
    const lazada = MARKETPLACES.find((x) => x.name === 'Lazada')!;
    expect(lazada.ratio ?? '1:1').toBe('1:1');
    expect(lazada.size).toBeGreaterThanOrEqual(330);
    expect(lazada.size).toBeLessThanOrEqual(5000);
    expect(lazada.maxKB).toBeLessThanOrEqual(3072);
  });

  it('say where their figures come from', () => {
    for (const m of MARKETPLACES) {
      expect(m.sources.length, m.name).toBeGreaterThan(0);
      for (const s of m.sources) expect(s.url, m.name).toMatch(/^https:\/\/[^\s]+$/);
      expect(m.rule.length, m.name).toBeGreaterThan(40);
    }
  });

  it(`were checked within the last ${RECHECK_AFTER_DAYS} days`, () => {
    for (const m of MARKETPLACES) {
      expect(m.checked, m.name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const age = (Date.now() - Date.parse(`${m.checked}T00:00:00Z`)) / 86_400_000;
      expect(age, `${m.name}: its figures were last checked on ${m.checked}. Read its sources again (src/landing/marketplaces.ts), update the figures if they changed, and the date.`).toBeLessThan(RECHECK_AFTER_DAYS);
      expect(age, m.name).toBeGreaterThan(-2);
    }
  });
});
