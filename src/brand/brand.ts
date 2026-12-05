/**
 * The Unsent brand in one place: colours, the mark and the wordmark.
 * Used by the header logo (src/ui/Logo.tsx) and by scripts/make-brand-assets.ts,
 * which draws the favicon, app icons, logo files and the social image from it.
 * See docs/BRAND.md for how to use them.
 */

export const BRAND_NAME = 'Unsent';
export const TAGLINE = 'File tools that never upload';
/** The source code: shown on the repository's social preview and the Licences page. */
export const REPOSITORY_URL = 'https://github.com/bowo-prasetyo/unsent';

/** Fixed brand colours, for artwork. The UI's light and dark themes live in src/ui/styles.css. */
export const COLORS = {
  /** Ink: the tile, links and primary buttons. */
  ink: '#3542b5',
  /** Paper: the envelope, and the light theme's background family. */
  paper: '#fffdf8',
  paperDeep: '#f7f5f0',
  /** The flap line: ink mixed into paper. */
  flap: '#c5caf0',
  /** Seal: the one warm accent. */
  seal: '#e0522b',
  sealLight: '#ffb59c',
  /** Night: the dark theme's background, and text on paper. */
  night: '#0f111a',
  text: '#1b1d26',
} as const;

export type MarkVariant = 'standard' | 'small' | 'maskable';

/**
 * The mark, drawn on a 64×64 grid: a sealed envelope on an ink tile.
 * - standard: 48 px and up; the seal shows its pressed ring.
 * - small: favicons (16–32 px); bolder flap, larger seal, no ring.
 * - maskable: full-bleed square for Android adaptive icons; the envelope sits inside the safe zone.
 */
export function markShapes(variant: MarkVariant = 'standard'): string {
  const c = COLORS;
  if (variant === 'small') {
    return [
      `<rect width="64" height="64" rx="13" fill="${c.ink}"/>`,
      `<rect x="9" y="16" width="46" height="33" rx="4.5" fill="${c.paper}"/>`,
      `<path d="M11.5 19.5 32 35l20.5-15.5" fill="none" stroke="${c.flap}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`,
      `<circle cx="32" cy="35.5" r="9" fill="${c.seal}"/>`,
    ].join('');
  }
  const envelope = [
    `<rect x="12" y="18" width="40" height="29" rx="4" fill="${c.paper}"/>`,
    `<path d="M14.5 21 32 34.5 49.5 21" fill="none" stroke="${c.flap}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<circle cx="32" cy="35" r="7" fill="${c.seal}"/>`,
    `<circle cx="32" cy="35" r="3.6" fill="none" stroke="${c.sealLight}" stroke-width="1.6"/>`,
  ].join('');
  if (variant === 'maskable') {
    return `<rect width="64" height="64" fill="${c.ink}"/><g transform="translate(32 32.5) scale(0.82) translate(-32 -32.5)">${envelope}</g>`;
  }
  return `<rect width="64" height="64" rx="14" fill="${c.ink}"/>${envelope}`;
}

/** A complete SVG file of the mark. */
export function markSvg(variant: MarkVariant = 'standard'): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${markShapes(variant)}</svg>`;
}

/**
 * The wordmark "unsent", outlined from Inter Display SemiBold by scripts/outline-wordmark.py.
 * Units: the x-height is 100; `baseline` is measured from the top of the ink box.
 */
export const WORDMARK = {
  width: 576.6,
  height: 129.6,
  baseline: 127.3,
  d: 'M35.6 129.3C49.4 129.3 59.6 123.2 66.4 111.9V127.3H89.9V27.3H65.9V83.8C65.9 100.9 56.6 108.3 44 108.3C31.3 108.3 23.9 100.7 23.9 86V27.3H0V89.8C0 115.4 14.7 129.3 35.6 129.3ZM132 70.7C132 53.7 141.4 46.2 153.9 46.2C166.7 46.2 174.1 53.9 174.1 68.6V127.3H198V64.8C198 39.1 183.3 25.3 162.3 25.3C148.6 25.3 138.5 31.3 131.7 42.6V27.3H108.2V127.3H132ZM255.5 129.6C280.3 129.6 298 117.3 298 97.8C298 83.1 288.8 74.4 269 70.3L251 66.6C242.7 64.8 237.7 61.1 237.7 55.1C237.7 48.3 244.2 43 254.7 43C265.6 43 272.9 49.5 273.1 58.4H295.5C294.9 37.9 278.4 25.1 254.1 25.1C229.7 25.1 213.9 37.5 213.9 55.9C213.9 71 223.9 80.8 243 84.8L260.1 88.3C268.5 90.1 273.7 93.6 273.7 99.6C273.7 106.7 266.7 111.7 255.2 111.7C243.2 111.7 236.2 106.2 235.2 96.4H211.6C213.1 117.9 231.2 129.6 255.5 129.6ZM355.5 129.5C378.9 129.5 397.4 116 401.2 96.4H378.9C376.1 104.9 368.1 110.7 356 110.7C339.9 110.7 330.7 99.8 330.1 83.5H402.4V77C402.4 46.3 383.3 25 354.5 25C326.5 25 306.7 47 306.7 77.4C306.7 107.7 325.5 129.5 355.5 129.5ZM330.3 67C331.9 52.7 341.1 43.9 354.9 43.9C368.7 43.9 378 52.7 379.5 67ZM439.6 70.7C439.6 53.7 449 46.2 461.5 46.2C474.3 46.2 481.6 53.9 481.6 68.6V127.3H505.6V64.8C505.6 39.1 490.8 25.3 469.9 25.3C456.2 25.3 446 31.3 439.2 42.6V27.3H415.7V127.3H439.6ZM576.6 27.3H556.3V0H532.3V27.3H514.9V46.5H532.3V102.1C532.3 119.2 541.9 127.3 562.3 127.3H576.6V108H566.4C558.7 108 556.3 105.7 556.3 98.6V46.5H576.6Z',
} as const;

/**
 * The horizontal lockup (mark + wordmark) on a grid 64 units tall. The wordmark's
 * x-height is centred on the envelope, and the gap equals a quarter of the mark.
 */
export const LOCKUP = (() => {
  const scale = 0.25; // x-height = 25 units, about the envelope's height minus its flap
  const gap = 16;
  const baseline = 35 + 12.5; // x-height centred on the seal's centre line
  const top = baseline - WORDMARK.baseline * scale;
  return {
    width: Math.round((64 + gap + WORDMARK.width * scale) * 10) / 10,
    height: 64,
    wordmarkTransform: `translate(${64 + gap} ${Math.round(top * 100) / 100}) scale(${scale})`,
  };
})();

/** The lockup as an SVG file. `wordmarkColor` defaults to text-on-paper; use "currentColor" inline. */
export function logoSvg(wordmarkColor: string = COLORS.text): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${LOCKUP.width} ${LOCKUP.height}">` +
    markShapes('standard') +
    `<path transform="${LOCKUP.wordmarkTransform}" fill="${wordmarkColor}" d="${WORDMARK.d}"/>` +
    `</svg>`
  );
}
