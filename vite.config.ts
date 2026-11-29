/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, runnerImport, type Plugin } from 'vite';

/**
 * Public path the app is served from. "/" by default; set BASE_PATH=/files/
 * for GitHub Pages project sites (https://<user>.github.io/<repo>/).
 */
const BASE = normalizeBase(process.env.BASE_PATH ?? '/');

function normalizeBase(base: string): string {
  return `/${base.replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/');
}

/**
 * Content-Security-Policy for production builds. This is the enforceable
 * half of the privacy promise: the page may not send data to any other
 * origin, so files cannot leave the device even if a dependency tried.
 * Not applied in dev, where Vite's HMR client needs inline scripts.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "connect-src 'self'",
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
      const assets = Object.keys(bundle)
        .filter((f) => !f.endsWith('.map') && !f.endsWith('.html'))
        .map((f) => BASE + f)
        .sort();
      const publicFiles = [`${BASE}favicon.svg`];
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

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Static hosts such as GitHub Pages have no single-page-app fallback, so a
 * deep link like /files/tools/pdf.merge would 404. Emit a real HTML file for
 * every tool, with its own <title> and description in the static HTML for
 * search engines, plus a 404.html that boots the app for anything else.
 */
function staticToolPages(): Plugin {
  return {
    name: 'static-tool-pages',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_options, bundle) {
      // Load the registry through Vite's module runner (same resolution as the app).
      const { module } = await runnerImport<typeof import('./src/modules/index')>('./src/modules/index.ts');
      const index = bundle['index.html'];
      if (!index || index.type !== 'asset') throw new Error('index.html missing from bundle');
      const shell = String(index.source);
      for (const op of module.createRegistry().list()) {
        const title = escapeHtml(`${op.title} — private, in your browser | Universal File Studio`);
        const description = escapeHtml(`${op.description} Free, and your files never leave your device.`);
        const html = shell
          .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
          .replace(/(<meta name="description" content=")[^"]*(")/, `$1${description}$2`);
        this.emitFile({ type: 'asset', fileName: `tools/${op.id}/index.html`, source: html });
      }
      this.emitFile({ type: 'asset', fileName: '404.html', source: shell });
    },
  };
}

export default defineConfig({
  base: BASE,
  plugins: [react(), contentSecurityPolicy(), offlineServiceWorker(), staticToolPages()],
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
