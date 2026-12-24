<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.svg" />
    <img src="docs/brand/logo.svg" alt="Unsent" height="56" />
  </picture>
</p>

# Unsent

**File tools that never upload.** One private place for everyday file tasks: PDFs, images, ZIP archives, Excel/CSV/JSON/XML/YAML data, and generic file tools. Process one file or hundreds, and chain steps into reusable workflows. **Everything runs in your browser. Files are never uploaded.**

- Spec and roadmap: [docs/SPEC.md](docs/SPEC.md)
- Languages: English, Indonesian and Japanese, chosen by the family's shared rules: the language chosen in any of the four apps applies to all four, and `?lang=` opens a page in one. The rules, the message format and the checks: [docs/i18n-family.md](docs/i18n-family.md); the shared words: [docs/i18n-glossary.md](docs/i18n-glossary.md). The engine is in `src/i18n/`. The frame's few messages are in `src/locales/<code>.json`; everything else (the pages, the operations' titles, settings, warnings and errors, the tool pages' copy) is in `src/locales/tools/<code>.json`. That English stays in the code and data, through `tm('key', 'English')` and `tmn(…)` from `src/i18n/messages.ts` (which also work in the worker) and `src/i18n/opText.ts`; `npm run messages` writes `src/locales/tools/en.json` from the operations, the landing pages and those calls, and a test fails when it is out of date or a translation lacks a message. File names, previews of results and the files themselves are data and stay as they are, marked `translate="no"`.
- Brand guide: [docs/BRAND.md](docs/BRAND.md)
- Sister app for typed or pasted values (text, JSON, numbers, colours): [Unsaid](https://github.com/bowo-prasetyo/unsaid). Matching pages link to each other; the links are in `src/landing/sister-links.json`, and `npm run sister-links` (after `npm run build`) checks them in both directions, as CI does.
- Cousin apps: [Intact](https://github.com/bowo-prasetyo/intact), the private .docx editor, and [Plumb](https://github.com/bowo-prasetyo/plumb), the private text editor ("Open in Plumb" on a text result). A Word document added here offers "Edit in Intact", one CSV, JSON, XML or YAML result offers "Open in Unsaid", and files come back the other way. The file goes from tab to tab in the browser (`src/family/handoff.ts`), never through a server. Free and open source, like the rest of the family.
- License: MPL-2.0. Third-party software and its licences: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), also shown on the site's Licences page. See [HEIC and patents](#heic-and-patents) before you redistribute.

Live at https://bowo-prasetyo.github.io/unsent/

## Features

| Module | Operations |
|---|---|
| PDF | Merge, split, rotate, reorder/extract, delete pages (pick pages by clicking their thumbnails), images to PDF, combine PDFs and images into one PDF, PDF to text (TXT), Markdown to PDF |
| Images | Resize (fit / cover / stretch), convert (PNG, JPEG, WebP, AVIF; reads GIF, BMP, iPhone HEIC and SVG, drawn sharp at any size), compress with MozJPEG/OxiPNG, fit on a square or other canvas (with trimming and a maximum file size, and presets for Shopee (square and 3:4), Tokopedia, Lazada, TikTok Shop, Amazon and Etsy), make the plain background of product photos pure white, another colour or transparent, add a text or logo watermark (in a corner or repeated across the picture, e.g. to mark what a copy of an ID card is for), find duplicate photos (identical, resized or converted copies, or near-identical shots), remove photo metadata losslessly |
| Video | Merge MP4 and MOV clips (copied without loss when they match; otherwise only the picture or sound that differs is re-encoded by the browser), trim (fast and lossless, or exact), extract the sound as M4A |
| Audio | Merge and trim M4A, MP3 and WAV, without re-encoding when the files match |
| Archives | Create ZIP, extract ZIP (with zip-slip and zip-bomb protection), list ZIP contents |
| Data | Convert between Excel (XLSX), CSV, JSON, XML and YAML, or reformat (keeps `00123` and IDs exact); export every Excel sheet; combine files into one workbook; keep, reorder, rename or remove columns and remove duplicate or empty rows (e.g. a product list before a marketplace upload) |
| Files | Batch rename with patterns or from a CSV or Excel list (e.g. photos named by SKU), streaming checksums for files of any size (SHA-256/1/512, MD5, CRC-32; `sha256sum`-compatible), file info (true type, dimensions, video and audio length and codecs, PDF details, EXIF and GPS, also for iPhone HEIC photos) |

- **Universal drop:** files are identified by content, and only the operations that apply are offered. A mix of PDFs and images can be combined into one PDF.
- **Results are not lost by accident:** while results haven't been downloaded, leaving the page (a link, or the Back or Forward button) asks first, and so does closing or reloading the tab.
- **Batch:** runs on a pool of Web Workers. A failure in one file never fails the batch. Results download as a ZIP, or are saved straight into a folder (Chromium-based browsers).
- **Workflows and library:** linear pipelines (called recipes in the code), type-checked before they run. Save them, see recent runs and repeat them on the Library page, all stored in this browser (IndexedDB), with export/import.
- **Memory pre-flight:** jobs are checked against the device's memory before they run; large batches automatically run fewer files at once, and images too large for the browser are flagged.
- **Results on disk:** long batches save each result in the browser's own storage on the device (OPFS) as it is made, instead of in memory, and ZIPs are built streaming. Intermediate and cleared results are deleted automatically.
- **Private and offline:** a strict Content-Security-Policy, no third-party scripts, and a service worker that precaches everything.
- **Page counts, nothing more:** the official site counts how often each page is shown, through GoatCounter: one request per page whose only content is the page's name, with no cookie or identifier. It is skipped when the browser sends Global Privacy Control or Do Not Track, and can be turned off on the Privacy page. Builds count only with `GOATCOUNTER_CODE` set (see Deploying), so every other copy sends nothing to any other site. Details: [docs/SPEC.md §6.2](docs/SPEC.md).
- **PDF page previews:** PDFs show their first page and page count, and the page tools show every page: click to delete or rotate, drag to reorder, click between pages to split. Drawn with PDF.js, on the device.
- **Fidelity:** PDF metadata is preserved, and JPEG EXIF and ICC profiles survive re-encoding. When something cannot be preserved, the app says so.

## HEIC and patents

Unsent reads iPhone photos (HEIC). HEIC photos are compressed with HEVC, a video format covered by patents held by several patent pools and companies, in some countries.

**The default build ships no HEVC decoder.** HEIC photos are decoded by the browser, on the user's device, with decoders the platform vendor provides and licenses:

1. the browser's own image decoder (Safari);
2. its HEVC video decoder, through WebCodecs: Chrome and Edge use the operating system's or the hardware's decoder, on most Mac, Windows and Android devices (`src/modules/image/webcodecsHeic.ts` reads the HEIF container and decodes each tile).

Where neither is available (Firefox; Chromium on Linux; some older systems), the page says so as soon as a HEIC photo is added, and suggests Safari, Chrome or Edge, or setting an iPhone to take JPEG photos.

**Optional: `HEIC_DECODER=libheif`.** Building with this setting adds a decoder for those browsers: **libheif 1.23.5** and **libde265 1.0.15**, compiled to WebAssembly by **libheif-js 1.23.5** ([libheif source](https://github.com/strukturag/libheif/tree/v1.23.5), [libde265 source](https://github.com/strukturag/libde265/tree/v1.0.15), [libheif-js source](https://github.com/catdad-experiments/libheif-js/tree/v1.23.5)). If you choose it, this is what you are shipping:

- **Licence: LGPL-3.0.** The decoder is not bundled with Unsent's code. The build copies libheif-js's file unmodified to `assets/vendor/libheif-js-<version>/libheif-bundle.js`, with its licence texts, and loads it by URL only when a HEIC photo can't be decoded otherwise. Replacing that file with another build of libheif-js swaps the decoder. The source links above, and the notices, must stay with what you distribute.
- **Patents: HEVC.** A licence for the HEVC patents is not included with libde265, Unsent or this repository. The risk is usually considered low for free, non-commercial software, but that is your call to make. The patents last into the early 2030s.

```bash
HEIC_DECODER=libheif npm run build
```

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

After adding or updating a dependency, run `node scripts/make-third-party-notices.mjs` to regenerate `THIRD_PARTY_NOTICES.md` and the Licences page data; the tests fail until it is current, and the end-to-end tests fail if the build includes a package the notices don't list.

The HEIC tests check the WebCodecs path against libheif, with ffmpeg standing in for the browser's HEVC decoder; they are skipped if ffmpeg is not installed. `npm run e2e` builds and tests two variants: the default build, and a `HEIC_DECODER=libheif` build (`*.libheif.spec.ts`).

Some unit tests use Python's openpyxl as an independent check of XLSX files (our output, and the real-world workbooks); they are skipped if openpyxl is not installed (`pip install openpyxl`). `scripts/make-xlsx-fixtures.py` regenerates the synthetic XLSX fixtures, and `scripts/make-heic-fixtures.py` the synthetic HEIC photos (needs pillow-heif). Real-world sample files live in `test/corpus/` (see its README) and are tested by `src/corpus.test.ts` and `e2e/corpus.spec.ts`.

## Landing pages

Every tool has search-optimised pages such as `/tools/csv-to-json` or `/tools/merge-pdf`. They are defined in `src/landing/landings.ts` (an operation plus preset settings and copy) and pre-rendered to static HTML at build time, with canonical links, structured data and a `sitemap.xml`. To add one, add an entry; the unit tests check that its slug, presets and related links are valid.

## Deploying

The app is a static site. `BASE_PATH` sets the URL path it is served from (default `/`):

```bash
BASE_PATH=/unsent/ SITE_URL=https://bowo-prasetyo.github.io/unsent/ npm run build
```

`GOATCOUNTER_CODE=<code>` turns on page counts, sent to `https://<code>.goatcounter.com` (the only other site the Content-Security-Policy then allows). Leave it unset for a copy that counts nothing. The deploy workflow reads it from the repository variable `GOATCOUNTER_CODE`. Before setting it, turn off every setting under the GoatCounter site's Data collection (Individual pageviews, Sessions, Referrer, User-Agent, Size, Country, Region, Language), so it keeps only counts per page, as the Privacy page says.

The build pre-renders every page to `tools/<slug>.html` (plus `index.html` and `404.html`), so deep links work on hosts without a single-page-app fallback; and the home page and tool pages again in each other language, to `<code>/index.html` and `<code>/tools/<slug>.html` (docs/i18n-family.md §7, docs/SPEC.md). A language's copies are kept from search engines until its code is in `INDEXED_LANGUAGES` in `src/i18n/pageLanguages.ts`, once a speaker has reviewed it. `SITE_URL` is used for canonical links, `hreflang` links, `sitemap.xml` and `robots.txt`.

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
src/modules/video/   video and audio: merge (copy or re-encode), trim, extract audio (Mediabunny), resampler, fixtures and their script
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
