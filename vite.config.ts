/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, runnerImport, type Plugin } from 'vite';

/**
 * Public path the app is served from. "/" by default; set BASE_PATH=/unsent/
 * for GitHub Pages project sites (https://<user>.github.io/<repo>/).
 */
const BASE = normalizeBase(process.env.BASE_PATH ?? '/');

function normalizeBase(base: string): string {
  return `/${base.replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/');
}

/**
 * GOATCOUNTER_CODE=<code> builds count page visits: one request per page
 * shown, to https://<code>.goatcounter.com/count, holding only the page's
 * name (src/ui/pageCount.ts, docs/SPEC.md §6.2). Only the official
 * deployment sets it (from the repository variable GOATCOUNTER_CODE), so
 * other copies, development and the tests send nothing.
 */
const GOATCOUNTER_CODE = process.env.GOATCOUNTER_CODE?.trim() ?? '';
if (GOATCOUNTER_CODE && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(GOATCOUNTER_CODE)) {
  throw new Error(`GOATCOUNTER_CODE must be a GoatCounter site code (lowercase letters, digits and hyphens), not "${GOATCOUNTER_CODE}".`);
}
const COUNTER_ORIGIN = GOATCOUNTER_CODE ? `https://${GOATCOUNTER_CODE}.goatcounter.com` : '';
const COUNTER_URL = COUNTER_ORIGIN ? `${COUNTER_ORIGIN}/count` : '';

/**
 * Content-Security-Policy for production builds. This is the enforceable
 * half of the privacy promise: the page may not send data to any other
 * origin, so files cannot leave the device even if a dependency tried.
 * Not applied in dev, where Vite's HMR client needs inline scripts.
 */
const CSP = [
  "default-src 'self'",
  // 'wasm-unsafe-eval' lets the page compile WebAssembly (image codecs, hashing). It does not allow eval().
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  // Previews of merged videos play from blob: URLs made on the device.
  "media-src 'self' blob:",
  // A counting build may also reach its counter, and nothing else (see GOATCOUNTER_CODE).
  `connect-src 'self'${COUNTER_ORIGIN ? ` ${COUNTER_ORIGIN}` : ''}`,
  "worker-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  // frame-ancestors is ignored in <meta>; deployments must send it as an HTTP header (see docs/SPEC.md).
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: (html) =>
      html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
  };
}

/**
 * Copies the files PDF.js loads on demand (fonts a PDF names but doesn't
 * embed, character maps for Chinese, Japanese and Korean text, and
 * decoders for JPEG 2000 and JBIG2 images) into the build, so page previews
 * never fetch anything from another site. See src/ui/pdfPreview.ts.
 */
function pdfjsData(): Plugin {
  return {
    name: 'pdfjs-data',
    apply: 'build',
    generateBundle() {
      const root = new URL('./node_modules/pdfjs-dist/', import.meta.url);
      for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
        for (const file of readdirSync(new URL(`${dir}/`, root))) {
          // QuickJS runs a PDF's own JavaScript, which previews never do.
          if (/quickjs/i.test(file)) continue;
          this.emitFile({ type: 'asset', fileName: `assets/pdfjs/${dir}/${file}`, source: readFileSync(new URL(`${dir}/${file}`, root)) });
        }
      }
    },
  };
}

/**
 * Copies the fonts Markdown to PDF writes with (Noto, SIL Open Font License)
 * into the build, as they are, so they are fetched from this site. See
 * src/modules/pdf/markdown/fonts.ts.
 */
function markdownFonts(): Plugin {
  return {
    name: 'markdown-fonts',
    apply: 'build',
    async generateBundle() {
      const { module } = await runnerImport<typeof import('./src/modules/pdf/markdown/fontFiles')>('./src/modules/pdf/markdown/fontFiles.ts', { configFile: false, logLevel: 'error' });
      for (const { file, source } of Object.values(module.FONT_FILES)) {
        this.emitFile({ type: 'asset', fileName: `assets/fonts/${file}`, source: readFileSync(new URL(`./node_modules/${source}`, import.meta.url)) });
      }
    },
  };
}

/**
 * HEIC_DECODER=libheif builds include libheif/libde265 (LGPL-3.0) as a HEIC
 * decoder for browsers that can't decode HEVC themselves. The default build
 * ships no HEVC decoder: HEIC photos are decoded by the browser (Safari, or
 * WebCodecs in Chrome and Edge). See README, "HEIC and patents".
 */
const HEIC_DECODER = process.env.HEIC_DECODER === 'libheif' ? 'libheif' : 'platform';

/** libheif-js's version: the HEIC decoder is served from a folder named after it. */
const LIBHEIF_JS_VERSION: string = JSON.parse(readFileSync(new URL('./node_modules/libheif-js/package.json', import.meta.url), 'utf8')).version;

/**
 * Copies files that are served as they are, not bundled:
 * - In HEIC_DECODER=libheif builds only: libheif-js's pre-built HEIC decoder
 *   (LGPL-3.0), byte for byte and apart from Unsent's code, so it can be
 *   replaced (see THIRD_PARTY_NOTICES.md), with its licence texts. It is
 *   loaded by URL from src/modules/image/heic.ts.
 * - THIRD_PARTY_NOTICES.md, as third-party-notices.txt, linked from the Licences page.
 */
function servedAsIs(): Plugin {
  return {
    name: 'served-as-is',
    apply: 'build',
    generateBundle() {
      const root = new URL('./', import.meta.url);
      if (HEIC_DECODER === 'libheif') {
        const vendor = `assets/vendor/libheif-js-${LIBHEIF_JS_VERSION}`;
        // ".js", not ".mjs": static hosts serve .js with a JavaScript type, which module imports require.
        this.emitFile({ type: 'asset', fileName: `${vendor}/libheif-bundle.js`, source: readFileSync(new URL('node_modules/libheif-js/libheif-wasm/libheif-bundle.mjs', root)) });
        this.emitFile({ type: 'asset', fileName: `${vendor}/LICENSE.txt`, source: readFileSync(new URL('node_modules/libheif-js/libheif-wasm/LICENSE', root)) });
        this.emitFile({ type: 'asset', fileName: `${vendor}/LICENSE-libheif-js.txt`, source: readFileSync(new URL('node_modules/libheif-js/LICENSE', root)) });
      }
      this.emitFile({ type: 'asset', fileName: 'third-party-notices.txt', source: readFileSync(new URL('THIRD_PARTY_NOTICES.md', root)) });
    },
  };
}

/** Files left out of the offline precache because only some tools need them; the service worker caches them on first use. */
const cachedOnFirstUse = (file: string): boolean => {
  // PDF.js loads its small colour-management module for every document, so it is precached.
  if (file === 'assets/pdfjs/wasm/qcms_bg.wasm') return false;
  return (
    // WebAssembly codecs are large (up to 3.5 MB for AVIF).
    file.endsWith('.wasm') ||
    /_mt[.-]/.test(file) ||
    // The HEIC decoder (libheif, 2 MB, with its WebAssembly inside): only for iPhone photos.
    file.startsWith('assets/vendor/libheif-js-') ||
    // Licence texts: read rarely.
    file === 'third-party-notices.txt' ||
    // The fonts Markdown to PDF writes with (Japanese: about 6 MB a weight): only that tool needs them.
    file.startsWith('assets/fonts/') ||
    // MathJax (1.8 MB): only for Markdown documents with equations.
    /^assets\/math-[\w-]+\.js$/.test(file) ||
    // PDF.js's fonts, character maps and decoders: only some PDFs need them. (PDF.js itself is
    // precached, so page previews work offline like everything else.)
    file.startsWith('assets/pdfjs/')
  );
};

/**
 * Emits a service worker that precaches every built file, so the whole
 * studio (including lazily loaded workers and codecs) works offline after
 * the first visit. The cache name is derived from the asset list, so each
 * deploy gets a fresh cache and old ones are dropped.
 */
function offlineServiceWorker(): Plugin {
  return {
    name: 'offline-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      // Large files only some tools need are cached on first use (see sw.template.js), not downloaded up front.
      const assets = Object.keys(bundle)
        .filter((f) => !f.endsWith('.map') && !f.endsWith('.html') && !cachedOnFirstUse(f))
        .map((f) => BASE + f)
        .sort();
      // Icons the browser asks for on every visit, so they work offline too. (The large PWA icons
      // and the social image are only fetched when installing or sharing.)
      const publicFiles = ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'manifest.webmanifest', 'icon-192.png'].map((f) => BASE + f);
      const precache = [BASE, ...publicFiles, ...assets];
      const version = createHash('sha256').update(precache.join('\n')).digest('hex').slice(0, 12);
      const source = readFileSync(new URL('./src/sw.template.js', import.meta.url), 'utf8')
        .replace('__CACHE_NAME__', `file-studio-${version}`)
        .replace('__PRECACHE__', JSON.stringify(precache))
        .replace('__SHELL__', JSON.stringify(BASE));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

/** Absolute public URL of the site, e.g. https://user.github.io/unsent/ (for canonical links and the sitemap). */
const SITE_URL = process.env.SITE_URL?.replace(/\/?$/, '/') ?? '';

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Pre-render every route to static HTML: the home page, every landing page
 * (/tools/csv-to-json), every operation page (/tools/pdf.merge, canonical to
 * its landing) and 404.html; and the home, landing and operation pages again
 * in each other language, in its folder (/ja/tools/csv-to-json:
 * docs/i18n-family.md §7). Static hosts such as GitHub Pages then serve a
 * real page with real content for every URL, and the app hydrates it.
 * Also writes sitemap.xml and robots.txt.
 */
function prerenderPages(): Plugin {
  return {
    name: 'prerender-pages',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_options, bundle) {
      const index = bundle['index.html'];
      if (!index || index.type !== 'asset') throw new Error('index.html missing from bundle');
      const shell = String(index.source);
      // Render through Vite's module runner, with the same base path as the app.
      const { module } = await runnerImport<typeof import('./src/entry-prerender')>('./src/entry-prerender.tsx', {
        configFile: false,
        base: BASE,
        logLevel: 'error',
      });
      const pages = await module.prerender(SITE_URL);
      for (const page of pages) {
        const urlPath = BASE + page.path.replace(/^\//, '');
        // Replaced by functions: page text may hold "$$" or "$&" (equations), which a replacement string would expand.
        const html = shell
          .replace(/<html lang="[^"]*">/, () => `<html lang="${page.lang}">`)
          .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(page.title)}</title>`)
          .replace(/(<meta name="description" content=")[^"]*(")/, (_, open: string, close: string) => `${open}${escapeHtml(page.description)}${close}`)
          .replace('</head>', () => `${page.head}\n  </head>`)
          .replace('<div id="root"></div>', () => `<div id="root" data-route="${escapeHtml(urlPath)}">${page.html}</div>`);
        if (page.file === 'index.html') index.source = html;
        else this.emitFile({ type: 'asset', fileName: page.file, source: html });
      }

      const sitemapUrl = SITE_URL ? `${SITE_URL}sitemap.xml` : null;
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: `User-agent: *\nAllow: /\n${sitemapUrl ? `Sitemap: ${sitemapUrl}\n` : ''}`,
      });
      if (SITE_URL) {
        this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: module.sitemapXml(pages, SITE_URL) });
      } else {
        this.warn('SITE_URL is not set: no canonical links or sitemap.xml were generated.');
      }
    },
  };
}

export default defineConfig({
  base: BASE,
  plugins: [react(), contentSecurityPolicy(), pdfjsData(), markdownFonts(), servedAsIs(), offlineServiceWorker(), prerenderPages()],
  define: { __LIBHEIF_JS_VERSION__: JSON.stringify(LIBHEIF_JS_VERSION), __HEIC_DECODER__: JSON.stringify(HEIC_DECODER), __COUNTER_URL__: JSON.stringify(COUNTER_URL) },
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true, outDir: process.env.OUT_DIR ?? 'dist' },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // PDF.js's default build needs Promise.try, which Node 22 lacks; its legacy build is the same code for older runtimes.
    alias: [{ find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' }],
  },
});
