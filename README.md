<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.svg" />
    <img src="docs/brand/logo.svg" alt="Unsent" height="56" />
  </picture>
</p>

# Unsent

**File tools that never upload.** One private place for everyday file tasks: PDFs, images, ZIP archives, Excel/CSV/JSON/XML/YAML data, and generic file tools. Process one file or hundreds, and chain steps into reusable recipes. **Everything runs in your browser. Files are never uploaded.**

- Spec and roadmap: [docs/SPEC.md](docs/SPEC.md)
- Brand guide: [docs/BRAND.md](docs/BRAND.md)
- License: MPL-2.0. HEIC decoding uses libheif and libde265 (LGPL-3.0), built into a separate file that is loaded only for HEIC photos.

Live at https://bowo-prasetyo.github.io/files/

## Features

| Module | Operations |
|---|---|
| PDF | Merge, split, rotate, reorder/extract, delete pages (pick pages by clicking their thumbnails), images to PDF, combine PDFs and images into one PDF |
| Images | Resize (fit / cover / stretch), convert (PNG, JPEG, WebP, AVIF; reads GIF, BMP and iPhone HEIC), compress with MozJPEG/OxiPNG, remove photo metadata losslessly |
| Archives | Create ZIP, extract ZIP (with zip-slip and zip-bomb protection), list ZIP contents |
| Data | Convert between Excel (XLSX), CSV, JSON, XML and YAML, or reformat (keeps `00123` and IDs exact); export every Excel sheet; combine files into one workbook |
| Files | Batch rename with patterns, streaming checksums for files of any size (SHA-256/1/512, MD5, CRC-32; `sha256sum`-compatible), file info (true type, dimensions, PDF details, EXIF and GPS) |

- **Universal drop:** files are identified by content, and only the operations that apply are offered. A mix of PDFs and images can be combined into one PDF.
- **Results are not lost by accident:** while results haven't been downloaded, leaving the page (a link, or the Back or Forward button) asks first, and so does closing or reloading the tab.
- **Batch:** runs on a pool of Web Workers. A failure in one file never fails the batch. Results download as a ZIP, or are saved straight into a folder (Chromium-based browsers).
- **Recipes and library:** linear pipelines, type-checked before they run. Save them, see recent runs and repeat them on the Library page, all stored in this browser (IndexedDB), with export/import.
- **Memory pre-flight:** jobs are checked against the device's memory before they run; large batches automatically run fewer files at once, and images too large for the browser are flagged.
- **Results on disk:** long batches save each result in the browser's own storage on the device (OPFS) as it is made, instead of in memory, and ZIPs are built streaming. Intermediate and cleared results are deleted automatically.
- **Private and offline:** a strict Content-Security-Policy, no third-party requests, and a service worker that precaches everything.
- **PDF page previews:** PDFs show their first page and page count, and the page tools show every page: click to delete or rotate, drag to reorder, click between pages to split. Drawn with PDF.js, on the device.
- **Fidelity:** PDF metadata is preserved, and JPEG EXIF and ICC profiles survive re-encoding. When something cannot be preserved, the app says so.

## Development

```bash
npm install
```

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run e2e
```

`npm run e2e` builds the app and runs Playwright against the production build. The first time, run `npx playwright install chromium`.

Some unit tests use Python's openpyxl as an independent check of XLSX files (our output, and the real-world workbooks); they are skipped if openpyxl is not installed (`pip install openpyxl`). `scripts/make-xlsx-fixtures.py` regenerates the synthetic XLSX fixtures, and `scripts/make-heic-fixtures.py` the synthetic HEIC photos (needs pillow-heif). Real-world sample files live in `test/corpus/` (see its README) and are tested by `src/corpus.test.ts` and `e2e/corpus.spec.ts`.

## Landing pages

Every tool has search-optimised pages such as `/tools/csv-to-json` or `/tools/merge-pdf`. They are defined in `src/landing/landings.ts` (an operation plus preset settings and copy) and pre-rendered to static HTML at build time, with canonical links, structured data and a `sitemap.xml`. To add one, add an entry; the unit tests check that its slug, presets and related links are valid.

## Deploying

The app is a static site. `BASE_PATH` sets the URL path it is served from (default `/`):

```bash
BASE_PATH=/files/ SITE_URL=https://bowo-prasetyo.github.io/files/ npm run build
```

The build pre-renders every page to `tools/<slug>.html` (plus `index.html` and `404.html`), so deep links work on hosts without a single-page-app fallback. `SITE_URL` is used for canonical links, `sitemap.xml` and `robots.txt`.

**GitHub Pages:** `.github/workflows/deploy-pages.yml` builds and deploys on every push to `main`. This needs a one-time setting: **Settings → Pages → Build and deployment → Source: GitHub Actions**. Don't use "Deploy from a branch", which serves the raw source files and shows a blank page.

Hosts that can set response headers should also send `Content-Security-Policy: frame-ancestors 'none'`. GitHub Pages can't.

## Adding an operation

1. Write an `OperationDef` (see `src/core/types.ts`) in a module's `operations.ts`. Put the heavy implementation behind a dynamic `import()` so it loads only in the worker.
2. Register it in `src/modules/index.ts`.

The tool page, drag-and-drop suggestion, settings form, batch support and recipe type-checking all follow from that definition.

## Layout

```
src/core/            registry, params, detection, pipeline runner, executors, worker pool, ZIP, reports
src/modules/pdf/     page ranges, pdf-lib helpers, image page layout, operations (+ lazy impl)
src/modules/image/   geometry, JPEG metadata/EXIF, lossless metadata removal, header sizes, canvas + WASM encoders, operations
src/modules/archive/ ZIP central-directory reader, create/extract/inspect
src/modules/data/    JSON value model, CSV/JSON/XML/YAML parse + serialise, XLSX reader/writer (+ test corpus)
src/modules/files/   rename patterns, digests (MD5/CRC-32/SHA), file info
src/landing/         search landing pages (operation + presets + copy)
src/brand/           name, tagline, colours, mark and wordmark (the source for every logo and icon)
src/ui/              React UI, page metadata, library (IndexedDB), memory pre-flight, PDF page previews (PDF.js)
src/entry-prerender.tsx  build-time renderer for static HTML
scripts/             fixture and brand-asset generators (see docs/BRAND.md)
e2e/                 Playwright tests against the production build (served like GitHub Pages)
test/corpus/         Real-world PDFs, workbooks, photos and camera files used by the tests
```
