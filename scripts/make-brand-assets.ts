/**
 * Draws every brand file from src/brand/brand.ts:
 *   public/favicon.svg, favicon.ico, apple-touch-icon.png, icon-192.png, icon-512.png,
 *   icon-maskable-512.png, og-image.png, and docs/brand/{mark,logo,logo-dark}.svg.
 *
 * Usage: node scripts/make-brand-assets.ts   (Node 22.18+, which runs TypeScript directly)
 * Rasterises with the Playwright Chromium the e2e tests use. The social image's headline
 * uses Inter Display from INTER_DIR (default /usr/share/fonts/opentype/inter), else system-ui.
 * The outputs are committed; rerun this after changing the brand.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium, type Page } from '@playwright/test';
import { BRAND_NAME, COLORS, LOCKUP, TAGLINE, logoSvg, markSvg, type MarkVariant } from '../src/brand/brand.ts';

const root = new URL('../', import.meta.url);
const out = (path: string) => new URL(path, root);
mkdirSync(out('docs/brand/'), { recursive: true });

// Vector files.
writeFileSync(out('public/favicon.svg'), markSvg('small') + '\n');
writeFileSync(out('docs/brand/mark.svg'), markSvg('standard') + '\n');
writeFileSync(out('docs/brand/logo.svg'), logoSvg(COLORS.text) + '\n');
writeFileSync(out('docs/brand/logo-dark.svg'), logoSvg(COLORS.paper) + '\n');

const browser = await chromium.launch().catch(() => chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }));
const page = await browser.newPage({ deviceScaleFactor: 1 });

/** Render HTML into a PNG of exactly width × height pixels. Transparent unless the HTML paints a background. */
async function png(p: Page, html: string, width: number, height: number): Promise<Buffer> {
  await p.setViewportSize({ width, height });
  await p.setContent(`<!doctype html><html><head><style>html,body{margin:0;background:transparent}svg{display:block}</style></head><body>${html}</body></html>`);
  await p.evaluate(() => document.fonts.ready);
  return p.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width, height } });
}

const sized = (svg: string, size: number) => svg.replace('<svg ', `<svg width="${size}" height="${size}" `);
const icon = (variant: MarkVariant, size: number) => png(page, sized(markSvg(variant), size), size, size);

writeFileSync(out('public/icon-192.png'), await icon('standard', 192));
writeFileSync(out('public/icon-512.png'), await icon('standard', 512));
writeFileSync(out('public/icon-maskable-512.png'), await icon('maskable', 512));
// iOS rounds the corners itself and shows transparency as black, so the touch icon is full-bleed.
writeFileSync(out('public/apple-touch-icon.png'), await icon('maskable', 180));

// favicon.ico: PNG images inside an ICO container (supported by every current browser).
const icoSizes = [16, 32, 48];
const images = await Promise.all(icoSizes.map((s) => icon('small', s)));
const header = Buffer.alloc(6 + 16 * images.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(images.length, 4);
let offset = header.length;
images.forEach((img, i) => {
  const e = 6 + 16 * i;
  header.writeUInt8(icoSizes[i]! % 256, e);
  header.writeUInt8(icoSizes[i]! % 256, e + 1);
  header.writeUInt16LE(1, e + 4); // colour planes
  header.writeUInt16LE(32, e + 6); // bits per pixel
  header.writeUInt32LE(img.length, e + 8);
  header.writeUInt32LE(offset, e + 12);
  offset += img.length;
});
writeFileSync(out('public/favicon.ico'), Buffer.concat([header, ...images]));

// Social image (Open Graph / X), 1200 × 630.
const interDir = process.env.INTER_DIR ?? '/usr/share/fonts/opentype/inter';
const fontFace = (file: string, weight: number) => {
  const path = `${interDir}/${file}`;
  if (!existsSync(path)) return '';
  return `@font-face{font-family:Brand;font-weight:${weight};src:url(data:font/otf;base64,${readFileSync(path).toString('base64')})}`;
};
const faces = fontFace('InterDisplay-Bold.otf', 700) + fontFace('InterDisplay-Medium.otf', 500);
if (!faces) console.warn(`Inter Display not found in ${interDir}; the social image falls back to system-ui.`);
const logoHeight = 88;
const og = `
<style>
  ${faces}
  .og{box-sizing:border-box;width:1200px;height:630px;padding:84px 96px;background:${COLORS.paperDeep};color:${COLORS.text};
      font-family:Brand,system-ui,sans-serif;display:flex;flex-direction:column;justify-content:space-between;position:relative;overflow:hidden}
  .og h1{font-size:84px;line-height:1.02;letter-spacing:-0.035em;font-weight:700;margin:0}
  .og h1 span{color:#b93c19}
  .og p{font-size:32px;line-height:1.35;font-weight:500;color:#5c6070;margin:22px 0 0;max-width:820px}
  .og .bar{position:absolute;left:0;right:0;bottom:0;height:14px;background:${COLORS.ink}}
</style>
<div class="og">
  ${logoSvg(COLORS.text).replace('<svg ', `<svg height="${logoHeight}" width="${(LOCKUP.width * logoHeight) / LOCKUP.height}" aria-label="${BRAND_NAME}" `)}
  <div>
    <h1>Every file task.<br><span>Nothing sent.</span></h1>
    <p>${TAGLINE}. PDF, image, ZIP, Excel and data tools that run entirely in your browser.</p>
  </div>
  <div class="bar"></div>
</div>`;
writeFileSync(out('public/og-image.png'), await png(page, og, 1200, 630));

await browser.close();
console.log('Brand assets written.');
