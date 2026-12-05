import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COLORS, LOCKUP, WORDMARK, logoSvg, markSvg } from './brand';

const file = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').trim();

describe('brand assets', () => {
  it('committed vector files match src/brand/brand.ts (rerun scripts/make-brand-assets.ts)', () => {
    expect(file('public/favicon.svg')).toBe(markSvg('small'));
    expect(file('docs/brand/mark.svg')).toBe(markSvg('standard'));
    expect(file('docs/brand/logo.svg')).toBe(logoSvg(COLORS.text));
    expect(file('docs/brand/logo-dark.svg')).toBe(logoSvg(COLORS.paper));
  });

  it('the manifest names the app and lists icons that exist', () => {
    const manifest = JSON.parse(file('public/manifest.webmanifest'));
    expect(manifest.short_name).toBe('Unsent');
    for (const icon of manifest.icons) expect(() => file(`public/${icon.src}`)).not.toThrow();
    expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
  });

  it('the social previews are PNGs of the sizes the sites expect, under GitHub’s 1 MB limit', () => {
    for (const [path, width, height] of [
      ['public/og-image.png', 1200, 630],
      ['docs/brand/github-social-preview.png', 1280, 640],
    ] as const) {
      const png = readFileSync(new URL(`../../${path}`, import.meta.url));
      expect(png.subarray(1, 4).toString('latin1'), path).toBe('PNG');
      // IHDR: width and height, big-endian, right after the signature and chunk header.
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], path).toEqual([width, height]);
      expect(png.length, path).toBeLessThan(1024 * 1024);
    }
  });

  it('the wordmark fits inside the lockup', () => {
    const [, ty, s] = LOCKUP.wordmarkTransform.match(/translate\([\d.]+ ([\d.]+)\) scale\(([\d.]+)\)/)!.map(Number);
    expect(ty).toBeGreaterThan(0);
    expect(ty! + WORDMARK.height * s!).toBeLessThan(LOCKUP.height);
  });
});
