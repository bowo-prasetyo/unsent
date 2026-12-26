# Unsent — Product & Technical Specification

Status: **Draft v0.8** · Covers the product direction and the architecture. Implemented in this repository: Phase 1 (core engine, PDF and image modules) and the Phase 2 modules (archives, data, files).

---

## 1. Summary

Unsent (formerly Universal File Studio) is a browser application that handles common file tasks, such as merging PDFs, resizing photos and converting formats, **entirely on the user's device**. People usually visit a different website for each of these tasks, and most of those sites upload the user's files. We offer one place to do them that is private, handles batches and can repeat a saved workflow.

**Positioning:** we do not compete on "does everything". We compete on three things that few competitors combine:

1. **Private.** Files never leave the device, and this can be checked (§6).
2. **Batch.** One operation over hundreds of files, limited only by the device.
3. **Repeatable.** Steps chained into saved workflows that the user runs again.

## 2. Goals and non-goals

### Goals
- Every operation works without a network connection after the first visit.
- Every operation has its own fast, indexable landing page (`/tools/<op>`). These pages are the main acquisition channel.
- One operation definition serves every surface: the tool page, drag-and-drop suggestions, batch runs and recipes.
- Fidelity is a feature: preserve metadata and structure wherever possible, and **say so explicitly** when something is lost.
- The UI stays responsive during heavy work, because all processing runs in Web Workers.

### Non-goals (for now)
- Server-side processing of any kind.
- Office document conversion (DOCX/XLSX/PPTX ↔ PDF). Doing this well in a browser means shipping LibreOffice compiled to WASM (≈50 MB+). Deferred to a possible desktop build (§10, Phase 4). Editing a Word document's text is Intact's job, the family's private .docx editor (§4.2).
- General video conversion (changing format, size or quality, compressing). Deferred to Phase 3, behind its own fidelity suite. Merging, trimming and extracting sound are done (§7.6), re-encoding only what they need to, with the browser's own encoders.
- Accounts, cloud sync, collaboration.

## 3. Users and key journeys

| Persona | Journey | What success looks like |
|---|---|---|
| **Searcher** (most traffic) | Googles "merge pdf", lands on `/tools/pdf.merge` | Merges in under 30 s. Sees that nothing was uploaded. Notices the other tools. |
| **Batch worker** | Has 100 product photos for a web shop | Drops them all, loads "Web-ready photos", downloads a ZIP |
| **Repeat user** | Does the same conversion every week | Saves a workflow once and reruns it in two clicks |
| **Privacy-sensitive** (legal, HR, medical) | Handles contracts and IDs | Can verify that no request leaves the device. Can strip EXIF/GPS. |

## 4. Product surface

### 4.1 Universal drop
- Binary files are identified by **content** (magic bytes), never by extension. `src/core/detect.ts`
- Text formats (CSV, JSON, XML, YAML) have no magic bytes. A file is first checked to be text (valid UTF-8 or UTF-16 with a BOM, no control bytes). Then the extension is used as a hint **that must agree with the content**: a `.json` that doesn't start with `{` or `[` is plain text. Without a usable extension, content decides (`<?xml`, `---`, consistent delimiters).
- A `%PDF-` marker counts only at the start of a file or after binary junk, so a note that mentions "%PDF-1.7" stays text.
- AVIF and HEIC share the HEIF container (`ftyp`). The major brand decides (`avif`/`avis`; `heic`, `heix`, `hevc`…); a generic major brand (`mif1`, `msf1`) is resolved from the compatible brands. Other `ftyp` files are MP4 video when a known MP4 brand is present (`isom`, `iso2`–`iso6`, `mp41`, `mp42`, `avc1`, `M4V `…), QuickTime when the brand is `qt  `; the sound-only brands `M4A ` and `M4B ` are M4A audio, and `M4P ` (protected iTunes purchases) stays unknown. Old QuickTime files without `ftyp` (first box `moov`, `mdat` or `wide`) are QuickTime. WAV is `RIFF`/`RF64` with `WAVE`; MP3 is an ID3v2 tag, or an MPEG layer III frame header checked in full (sync, version, bitrate and sample-rate indexes) with a second frame where the first one ends.
- An operation can narrow when it is **suggested** (`suggestWhen`) without narrowing what it accepts: Combine into one PDF is suggested for a mix of PDFs and images only, since Merge PDFs and Images to PDF are the better fits for PDFs or images alone. It stays usable on its own page and in recipes.
- The studio offers only the operations that accept **every** dropped file, `registry.operationsFor(kinds)`.
- Suggestions are ordered most specific first. Type-specific tools ("Merge PDFs") come before **universal** tools (Create ZIP, Batch rename, Checksums, File info), which accept any file, including unrecognised ones. A mixed selection gets the universal tools plus a hint that type-specific tools need files of one type.

### 4.2 Tool pages and search landing pages
- **Landing pages** (`src/landing/landings.ts`) target what people search for: `/tools/csv-to-json`, `/tools/merge-pdf`, `/tools/excel-to-csv`, `/tools/sha256-checksum`… There are 56 of them. Each is one operation with **preset settings**. Preset fields are hidden, so the page does exactly what its title says, and further steps can still be added.
- Every operation has exactly one **primary** landing. Its slug is the canonical URL for the operation. `/tools/<module.verb>` (e.g. `/tools/pdf.merge`) keeps working and shows the same page, with `rel="canonical"` pointing to the slug.
- Page content: H1, a lead (the meta description, 100–170 characters), "What you get" (facts specific to the page, which must match what the code does), "How it works", an FAQ (always opening with the upload question), related pages, and a directory of every tool and conversion for internal linking.
- **Pre-rendered at build time** (`src/entry-prerender.tsx`, rendered through Vite's module runner). Every route is written as static HTML with its real content, then hydrated. The page reads correctly with JavaScript disabled. If the HTML is for a different route (the offline fallback serves the home page for every URL), the app renders afresh instead of hydrating.
- **Head:** a unique `<title>` and description, `rel="canonical"`, Open Graph and Twitter tags, and JSON-LD (`WebApplication`, `FAQPage`, `BreadcrumbList`, with `<` escaped). The 404 page is `noindex`. During client-side navigation, the title, description and canonical are updated.
- **URLs without redirects:** pages are written as `tools/<slug>.html`, which GitHub Pages serves at `/tools/<slug>` directly. A folder `index.html` would answer with a 301 redirect to `/tools/<slug>/`.
- **`sitemap.xml`** lists canonical pages only (with their reviewed language copies as `hreflang` alternates, see Languages below), and **`robots.txt`** points to it. Both need `SITE_URL` at build time; the deploy workflow derives it from the repository.
- **Links to Unsaid**, the sister app for typed or pasted values ([bowo-prasetyo/unsaid](https://github.com/bowo-prasetyo/unsaid)). A landing page whose task Unsaid does for pasted text (the data conversions, CSV and JSON to Excel, the JSON formatter and minifier, the checksum pages) has a "Pasted text, not a file?" note linking to Unsaid's page for it, and Unsaid's matching pages link back. Every page's footer links to Unsaid. The links are data in `src/landing/sister-links.json` (Unsaid's are in its `src/ui/sister-links.json`), and `scripts/check-sister-links.mjs`, the same script in both repositories, checks them in CI (`.github/workflows/sister-links.yml`): every page Unsaid links to, as listed on Unsaid's main branch, must exist in this build, so renaming or removing one fails the pull request; and every page linked here must be in Unsaid's live sitemap, which warns on pull requests (Unsaid may not have deployed a new page yet) and fails the daily run. To rename a linked page, keep the old one until Unsaid links to the new one.
- **Handoffs between the family's apps** (`src/family/handoff.ts`). Unsent, Unsaid, [Intact](https://github.com/bowo-prasetyo/intact) and [Plumb](https://github.com/bowo-prasetyo/plumb) share the origin `bowo-prasetyo.github.io`, so a file can go from one to another without being uploaded or stored: the sending app keeps it in memory and opens the receiving app in a new tab with a one-time token in its address (`#receive=<token>`; Intact's and Plumb's `#/?receive=<token>`); the new tab asks for it on the app's BroadcastChannel (`<app>-tabs`) and the sender answers, once, or forgets it after a minute. It is Intact's own protocol between its tabs, so Intact receives unchanged. The sending tab keeps its work.
    - **Open in Unsaid**: one CSV, JSON, XML or YAML result up to 10 MB opens in Unsaid's CSV viewer, JSON formatter, XML to JSON or YAML to JSON.
    - **Open in Plumb**: one text result (CSV, JSON, XML, YAML or a text report) up to 50 MB opens in Plumb, the family's text editor, as a draft to change and save to a file.
    - **Edit in Intact**: a Word document (`.docx` and its kin, found by their `word/document.xml` part; Unsent itself treats them as ZIPs) gets a note offering Intact, the family's private .docx editor.
    - **Received**: a file handed over by Unsaid ("Open in Unsent"), Intact or Plumb (a PDF, picture or data file dropped there, or Plumb's "Open in Unsent") is added to the file list.
    - Offered only on the family's origin (`VITE_FAMILY_ORIGIN`, set to the local server in the tests): a copy hosted elsewhere shows the links without the buttons.
    - **Checked**: `src/family/family-pages.json` lists every family page Unsent links or hands files to (the apps' homes, and the Unsaid tools above). `scripts/check-family-links.mjs`, the same script in all four apps' CI, fails a pull request that removes a page another app lists, and checks every listed page on the live sites (a warning on pull requests, a failure in the daily run). A unit test keeps the list and the code in step.
    - The Library page says that clearing the site's data in the browser removes what all four apps keep on the shared address, and that Export keeps a copy. The protocol file is the same in Unsaid; Intact's copy is `src/family.js`.
- A mistyped slug (e.g. `/tools/csv-json`) gets a 404 with a "Did you mean…" link.
- Languages: the family's (English, Indonesian and Japanese), chosen by its shared rules and written in its message format ([i18n-family.md](i18n-family.md); shared words in [i18n-glossary.md](i18n-glossary.md)). Every screen is translatable and translated: the pages, the operations (titles, settings, warnings and errors, which the worker writes in the reader's language) and every tool page's copy and questions. English pages are pre-rendered in English and turn to the reader's language once hydrated, title and description included; the language menu is in the footer. Results and the files written are the same in every language.
- **Pages for search engines in each language** ([i18n-family.md](i18n-family.md) §7): the home page and every tool page (landing and operation pages) are also pre-rendered in Indonesian and Japanese, in a folder per language with the same English slugs: `/unsent/id/`, `/unsent/ja/tools/merge-pdf`. Each copy has `<html lang>`, title, description, text, structured data and `og:locale` in its language before any script runs, and its links stay in its folder. The folder decides the page's language, after `?lang=` and before the family's choice; nobody is redirected by the browser's languages. On a page with copies, the language menu moves to the copy in the language chosen (the same page: its work stays, and the history entry is replaced) and saves the choice for the family. The library, privacy, licences and page-not-found pages have one address. Offline, the cached app opens a copy in its language. The languages are listed in `src/i18n/pageLanguages.ts`:
  - `PAGE_LANGUAGES`: the languages with copies (the translations there are; a test keeps them the same).
  - `INDEXED_LANGUAGES`: those a speaker has reviewed: Indonesian and Japanese. Until a language is in it, its copies are `noindex`, with no canonical link, no `hreflang` and no sitemap entry, and English pages name no copies. Once it is, each copy is canonical to itself, every page with copies has an `hreflang` link for each indexed language and `x-default` for English, `og:locale:alternate` for the others, and `sitemap.xml` lists the copies with the same alternates. Before adding a code, a speaker reviews the language and checks the words people search for in it (§7.7, §7.9).
- Not done yet: per-page Open Graph images; and a search box.
### 4.3 Batch processing
- Each step runs over all of its files with bounded concurrency. The limit is the worker pool size, `min(cores − 1, 4)`.
- **A failure in one file never fails the batch.** Failures are collected per file and shown with the reason.
- Progress is reported per step and **inside** a running invocation (workers post throttled 0–1 fractions), so one huge file still shows movement. Cancelling stops work in progress and discards it.
- Output order matches input order. The user can reorder inputs, which matters for merge.

### 4.4 Workflows (recipes in the code)
- **The word people see is "workflow"**, the same as in Unsaid, the sister app ("Save workflow", "Load workflow…", "Saved workflows"). The code and storage keep "recipe" (`checkRecipe`, the IndexedDB store `recipes`, the export format `file-studio-recipes`), so workflows saved or exported before the rename keep working; this section uses "recipe" in that sense.
- A recipe is a **linear** list of `{ opId, params }` steps, serialisable as JSON.
- Recipes are **type-checked before running** (`checkRecipe`). Each step must accept every kind of file the previous step can produce. Errors appear on the step that is wrong, and Run stays disabled.
- After a step whose outputs are `dynamic` (Extract ZIP), only universal operations can follow, so "Extract → Rename → Create ZIP" is valid. To work on extracted files by type, "Use as new input" re-enters them with their detected kinds.
- Presets ship with the app. User recipes are saved in the browser's IndexedDB and managed on the **Library** page (§5.3).
- **Why linear first:** most users never wire up a node graph. Operations already declare typed inputs and outputs, so a graph editor can be added later on the same engine without a rewrite.

### 4.5 Results
- One output gives a direct download. Several outputs give "Download all (ZIP)" (fflate, store-only for already-compressed formats) plus per-file downloads.
- The total size change is shown, e.g. "88% smaller".
- "Use as new input" feeds the outputs back in for ad-hoc chaining.
- Warnings, such as metadata that could not be carried over, are shown once per run, not once per file.
- Text results (reports, conversions) get an **inline preview** of the first 64 KB, so a checksum or a file-info answer needs no download.
- **Reports** (List ZIP contents, Checksums, File info) are ordinary CSV or JSON files, so they can feed straight into the data module.

## 5. Architecture

```
┌──────────────────────── UI thread ────────────────────────┐
│  React UI ── Workspace ── ParamForm (generated from schema) │
│       │                                                     │
│  OperationRegistry (metadata only: ids, params, types)      │
│       │                                                     │
│  Pipeline runner: checkRecipe → runRecipe → runStep         │
│       │  (concurrency, per-file failures, abort, progress)  │
│  Executor interface                                         │
│       ├── InlineExecutor   (tests, fallback)                │
│       └── WorkerPoolExecutor ──postMessage(Blob)──┐         │
└───────────────────────────────────────────────────│─────────┘
                                                    ▼
┌──────────────────────── Worker(s) ────────────────────────┐
│  operation.worker.ts → executeInline → op.run()             │
│     lazy import: pdf/impl.ts (pdf-lib), image/canvas.ts     │
└─────────────────────────────────────────────────────────────┘
```

### 5.1 The operation registry (the core decision)

Every capability is one `OperationDef` (`src/core/types.ts`):

| Field | Purpose |
|---|---|
| `id` | Stable `<module>.<verb>`. Used in URLs and saved recipes; never renamed. |
| `accepts: FileKind[]` | Input kinds, from content sniffing |
| `cardinality` | `each` (resize), `all-to-one` (merge), `each-to-many` (split), `all-to-many` (batch rename) |
| `minInputs` | e.g. merge needs 2 |
| `params: ParamDef[]` | Schema that **generates the settings form** and validates input. `visibleWhen(values, inputKinds)` hides settings that don't apply to the current settings or input types. |
| `outputKind(input, params)` | Used to type-check recipes before running. May return `dynamic` when outputs are only known at run time (extracting a ZIP). |
| `run(inputs, params, ctx)` | The implementation. `ctx` carries `signal`, `progress`, `warn`. |

All surfaces derive from this one definition:

- **Drag-and-drop**: `operationsFor(kinds)`
- **Tool pages**: one route per `id`
- **Batch**: `runStep` over all files
- **Recipes**: `checkRecipe` chains `outputKind` → `accepts`
- **Search**: titles, descriptions and keywords

Adding a feature means writing an `OperationDef` and registering it in `src/modules/index.ts`.

### 5.2 Workers and memory
- Files move between threads as `Blob`s. These are passed by reference, so a 200 MB PDF is not copied to reach a worker.
- Implementations are **lazy-loaded** (`run: async (...) => (await import('./impl')).merge(...)`). The UI bundle carries only metadata. pdf-lib (~420 KB) loads inside the worker on first use.
- A worker that crashes (usually out of memory on a huge image) fails only its own jobs with a clear message and is replaced.
- **Memory pre-flight** (`core/memory.ts`, `ui/preflight.ts`): before a job runs, each operation estimates its peak memory from what can be learned cheaply.
  - *Inputs:* image dimensions are read from file headers (up to 512 KB, since a JPEG's EXIF can push its dimensions back) and give 4 bytes per pixel plus copies. A ZIP/XLSX's uncompressed size comes from its central directory, read from the end of the file. Otherwise the file size is used.
  - *Budget:* the estimate is compared with the device's budget: a quarter of `navigator.deviceMemory` (Chromium; reported RAM, capped at 8 GB), limited by the JS heap limit. Where browsers don't say, 2 GB is assumed on computers and 1 GB on iPhone/iPad.
  - *Parallelism:* when the largest files running at once would exceed the budget, the job **runs fewer files in parallel**, down to one at a time, and says so.
  - *Warnings:* above 60% of the budget the job runs with a caution; above 100% it gets a clear warning with advice (fewer files, resize first). Images larger than the browser's canvas (16.7 MP on iPhone/iPad, 268 MP elsewhere) are flagged as certain to fail for drawing operations. Lossless metadata removal and hashing don't draw, so they aren't affected.
  - *Result ZIPs:* when results held in memory add up to more than 40% of the budget, the results area suggests Save to folder over a ZIP built in memory. (Results on disk, below, don't need this.)
  - *Accuracy:* these are documented heuristics, not measurements; browsers expose neither free memory nor a tab's usage. Each operation declares its estimate next to its definition (`OperationDef.memory`).

### 5.3 Storage
- **Library** (`ui/storage/library.ts`): IndexedDB database `file-studio` with stores `recipes`, `history` (indexed by time) and `settings`. It uses a small promise wrapper with no dependency, and change notifications go to this tab and others via BroadcastChannel.
  - *Recipes (shown as workflows):* save, rename, delete and use, on the **Library** page (`/library`) and from the workflow menu. Export/import as a JSON file (`file-studio-recipes`, version 1), because nothing syncs by design. Imported files are untrusted: each step must name a registered operation and pass parameter validation, unknown settings are dropped, and rejected recipes are listed with the reason.
  - *History:* each run records its steps and settings, step titles, input count/kinds/bytes, **up to five file names**, output count/bytes, failures, status and duration, **never file contents**. The newest 200 runs are kept. "Use these settings" reopens a run's recipe in the studio. History can be turned off (new runs aren't recorded) and cleared.
  - *Migration:* recipes saved in `localStorage` by earlier versions are moved into IndexedDB on first start, and the old key is removed.
  - *Fallback:* where IndexedDB can't be opened (some private-browsing modes), an in-memory library is used and the page says nothing will be kept.
  - `/library` is pre-rendered (a loading state, filled after hydration), marked `noindex`, and left out of the sitemap.
- **Save to folder** (implemented, `src/ui/saveToFolder.ts`): in browsers with the File System Access API (Chromium-based desktop browsers), results can be written straight into a folder the user picks. Each file is streamed to disk, so large results never have to be zipped in memory. Subfolders come from paths (e.g. extracted archives), path segments are sanitised, and existing files are never overwritten: a new name like `photo (2).jpg` is used. Elsewhere the button is hidden and ZIP download remains.
- **Results on disk** (`core/spill.ts`, `core/worker/opfsSpill.ts`, `ui/spillStore.ts`): a long batch writes each result to the **Origin Private File System** as soon as it is made, instead of holding it in memory until download. The app then keeps only a `File` that reads from disk.
  - *When:* a Library setting, "Save results in this browser's storage": **When a batch is large** (default: when the expected results, about the inputs' size or an archive's uncompressed size, exceed a quarter of the memory budget, i.e. 256 MB on iPhone/iPad and 512 MB on computers without a memory hint), **Always**, or **Never**. The studio says before a run that results will be saved on the device, and the results say where they are.
  - *Where it happens:* inside the operation workers, through synchronous access handles, the one OPFS write API every current browser offers (Safari 15.2+), which only exists in workers. Outputs are streamed to disk in chunks. An output that is one of its inputs, unchanged, is not written again.
  - *Streaming outputs:* operations can write large outputs piece by piece through `RunContext.output()`. "Create ZIP" and "Download all (ZIP)" use it, and ZIPs are now built streaming (fflate's `Zip`; inputs read in chunks, already-compressed files stored), so neither the inputs nor the archive have to fit in memory when results are on disk.
  - *Clean-up:* intermediate results are deleted as soon as the next step has used them, so a 3-step recipe on 500 photos keeps at most two sets at a time. Anything the page no longer shows or uses (after Clear, a new run, or removing files) is deleted. Each tab writes to its own folder and holds a **Web Lock** on it while open; on start-up, folders whose lock nobody holds (tabs that closed or crashed) are deleted. "Use as new input" keeps the files, since the new inputs read from them.
  - *Full or missing storage:* space is checked before each write (keeping 64 MB free). If storage is full or unavailable, results stay in memory and the user is told once; nothing fails because of it.
  - *Limits:* storage counts against the site's quota, which browsers grant generously (a share of free disk) but may evict under pressure; results are temporary by design, so persistence isn't requested. ZIPs are limited to 4 GB (no ZIP64 in fflate).

### 5.4 Offline
- A build-time plugin emits `sw.js`, which precaches every built file. Lazily loaded worker chunks are included. The cache name is a hash of the file list, so each deploy replaces the old cache.
- Navigation requests fall back to the cached app shell, so every route works offline.
- WebAssembly codecs (`.wasm`, up to 3.5 MB for AVIF) are left out of the upfront precache, so the first visit stays light. The service worker caches any content-hashed asset when it is first fetched, so a codec used once also works offline afterwards.
- e2e coverage: load once, go offline, reload, merge PDFs.

## 6. Privacy and trust

"Local" must be **verifiable**, not just claimed:

1. **Content-Security-Policy** (injected at build): `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; …`. Even a compromised dependency cannot send data to another origin. A build that counts pages (§6.2) adds exactly one origin to `connect-src`, its counter's. `'wasm-unsafe-eval'` allows compiling WebAssembly (codecs, hashing) and nothing else: `eval()` stays blocked.
   - Deployments **must** also send `frame-ancestors 'none'` as an HTTP header, because browsers ignore it in `<meta>`.
2. **No third-party scripts, fonts, analytics or ads.** Ads and trackers would contradict the product's core promise. The one measurement is page counts (§6.2): aggregate, never identifying anyone, disclosed on the Privacy page and easy to turn off. No third-party script is loaded for it.
3. **e2e test** that fails if the page makes any request to another origin during a full workflow (the default build, which counts nothing).
4. **Metadata control:** image operations offer "Keep where possible / Remove", which strips EXIF including GPS location. "Remove photo metadata" does it losslessly, and File info shows whether a photo reveals its location.
5. **Open-source core** (MPL-2.0), so the claims can be audited.

### 6.1 Licences and third-party notices
- `scripts/make-third-party-notices.mjs` holds the catalogue of everything the built site includes that Unsent did not write: npm packages (versions read from `node_modules`) and components compiled inside them (libheif and libde265 in libheif-js; MozJPEG, libwebp, libavif, libaom and OxiPNG in jSquash; OpenJPEG, the PDFium JBIG2 decoder, qcms, fonts, CMaps and an ICC profile in PDF.js). Compiled-in components are pinned to the package version they were checked against; generation fails when that package changes.
- It writes `THIRD_PARTY_NOTICES.md` (every component with its full licence text, identical texts printed once) and `src/legal/thirdParty.json`. The build serves the notices as `third-party-notices.txt`; the **Licences page** (`/licences`, linked from every page's footer) shows the summary, the HEIC decoder details and the IJG attribution libjpeg's licence asks for.
- Checks: a unit test fails when the generated files are out of date or a runtime dependency is missing; an end-to-end test reads the build's source maps and fails if any bundled npm package is not listed.
- **HEIC decoder (optional, LGPL):** the default build ships none (§7.2). In `HEIC_DECODER=libheif` builds, libheif-js's file is served unmodified from `assets/vendor/libheif-js-<version>/`, with its licence texts, apart from the app's code, and loaded by URL; the notices and the Licences page name the exact versions and link their source. The Licences page lists only what its build includes; the notices list both, marking the optional components.

### 6.2 Page counts

Decided on 10 December 2026: **aggregate counts per page that never identify a user**, to learn which tools and landing pages are used (for example, to rank the roadmap). Counting is on by default, disclosed and easy to turn off. That replaces the earlier rule that any analytics must be opt-in: opt-in counts would be too few, and too skewed, to rank pages by.

- **What is sent** (`src/ui/pageCount.ts`): when a page is shown (first load or client navigation), one `GET` to `https://<code>.goatcounter.com/count?p=<page>`. `p` is the page's fixed name: `/`, `/library`, `/licences`, `/privacy`, `/tools/<slug>` or `/tools/<op>` for pages that exist, and `/404` for any other address, so nothing typed into the address bar is sent. Nothing else is in the request: no title, referrer (`referrerPolicy: 'no-referrer'`, so the query string such as `?lang=` stays on the page), screen size, cookie (`credentials: 'omit'`) or identifier. The response is not read; failures (offline, blocked) are ignored. The same page shown twice in a row counts once.
- **Not counted** when the browser sends Global Privacy Control or Do Not Track, when it is driven by automation (`navigator.webdriver`), or when the reader turns counting off on the **Privacy page** (`/privacy`, linked from every footer), which is kept in this browser (`localStorage`, `file-studio-page-counts`). Only Unsent's own pages are covered: Unsaid, Intact and Plumb share the origin but count nothing.
- **Where:** a hosted [GoatCounter](https://www.goatcounter.com/) site (open source, no cookies). No GoatCounter script is loaded: the request is made by Unsent's own code, so `script-src` stays `'self'`. GoatCounter receives the request's IP address and User-Agent, as any server would; the site's **Data collection** settings must be set to keep only counts per page, which is what the Privacy page promises: *Individual pageviews*, *Sessions*, *Referrer*, *User-Agent*, *Size*, *Country*, *Region* and *Language* all off. Use a GoatCounter site of Unsent's own (settings are per site), with its *Your site* set to the live address. Its dashboard is public (*Dashboard viewable by*: Anyone), and the Privacy page links to it, so anyone can see that only counts per page are kept. The official site is `bp-unsent` (https://bp-unsent.goatcounter.com/). **Check these settings before setting the variable below**, and again after any change GoatCounter makes to them.
- **Only the official build counts.** `GOATCOUNTER_CODE=<code>` at build time sets the counter and adds `https://<code>.goatcounter.com` to `connect-src`. The deploy workflow takes it from the repository variable `GOATCOUNTER_CODE`; while that is unset, the site counts nothing. Development, the tests and every copy hosted elsewhere count nothing, and their Privacy page says so.
- **Tests:** unit tests (`pageCount.test.ts`) for the request (only `p`), the page names, and every reason not to count; an e2e test that the default build's Privacy page says it counts nothing and that no request leaves its origin. A counting build was checked in Chromium by hand (requests to the counter intercepted): one request per page with only `p`, no referrer or cookie, none after turning counting off, with Global Privacy Control, or under automation.

## 7. Modules

### 7.1 PDF (Phase 1 — implemented)

| Operation | id | Notes |
|---|---|---|
| Merge | `pdf.merge` | Keeps first document's Info dictionary (title, author, keywords, producer, dates). |
| Split | `pdf.split` | Every page, or custom ranges ("1-3, 4-6, 7-"). |
| Rotate | `pdf.rotate` | Cumulative; selected pages. **Edits the file in place**, so forms, bookmarks and tags survive. |
| Reorder / extract | `pdf.reorder` | "3, 1, 2", "last-1" (reverse). |
| Delete pages | `pdf.delete-pages` | In place; refuses to delete every page. |
| Combine into one PDF | `pdf.combine` | PDFs and images in input order. PDF pages are copied unchanged (as in merge, with the first PDF's info and the same feature warnings); each image becomes a page laid out as in Images to PDF. Image pages default to the **first PDF's page size**, turned to suit each image; A4, US Letter or image size can be chosen. Suggested only for a mix of PDFs and images. |
| PDF to text | `pdf.to-text` | The text printed on the pages, read with PDF.js (below), saved as UTF-8 `.txt`. All pages or a page range, in the order given. Lines are rebuilt from PDF.js's line ends and the text's positions: a baseline that moves, or text that goes back to the left, starts a line; text placed apart on one line (table cells) gets a space; a gap clearly larger than the page's usual line spacing (a low quantile of its line gaps), a jump up (a new column) or a change of text size starts a paragraph (a blank line). Lines kept as on the page, or each paragraph's lines joined (words split by a hyphen at a line end, or by a soft hyphen, are put back together; Chinese, Japanese and Thai lines are joined without a space). Ligatures are spelt out. Between pages: a line with the page number, a blank line, or a form feed. Pages without text (scans) are named in a warning; a PDF with no text at all fails with a message about OCR, which is not offered. Form fields and annotations are not read. |
| Markdown to PDF | `pdf.from-markdown` | Each Markdown file (a `markdown` kind, known by its extension: `.md`, `.markdown`, `.mdown`, `.mkd`…) becomes a PDF; pictures dropped with it are matched to the ones it shows by path, then by file name, case ignored. GitHub-flavoured Markdown read with marked: headings (with a rule under levels 1 and 2), emphasis, strikethrough, inline code, links, lists, task lists, quotes, code blocks, tables (column alignment, the header row repeated on each page), rules and pictures (scaled to the text width, Exif orientation kept). YAML front matter is left out; its `title` becomes the PDF's title, else the first level-1 heading. Simple inline HTML (`b`, `i`, `code`, `s`, `a`, `br`, `img`) is understood; other HTML is shown as text, with a warning. Links: web and `mailto:` addresses and `#heading` anchors (GitHub's heading ids) become clickable; headings become nested bookmarks. Pages A4 or US Letter, text 10, 11 or 12.5 pt, page numbers optional. Text is written in Noto Sans (four styles) and code in Noto Sans Mono, embedded as subsets; Japanese and Chinese characters use Noto Sans JP, fetched only when a document has them. Lines break at spaces and, for Japanese and Chinese, between characters, never before closing or after opening punctuation. Equations (`$…$` and `\(…\)` inline, `$$…$$`, `\[…\]` and ```` ```math ```` blocks; not across a code span, and not `$5 and $10`) are typeset with MathJax 3 (TeX in, SVG out, all its TeX packages but those that load files or hide errors), loaded only for documents with equations and cached on first use (1.8 MB); its glyph outlines are drawn as PDF paths (with Unsent's own SVG path conversion, as pdf-lib's draws smooth quadratic curves wrongly), letters MathJax has no glyph for are written in the document's fonts, and each equation's TeX is written behind it as invisible text, so copying or searching finds it. Inline equations sit on the baseline, and a tall one makes its line taller; displayed ones are centred and shrunk to fit the width. Numbered equations (`\tag`, numbered environments), which MathJax makes page-wide for the browser to place, are laid out across the text's width, the number at the right edge, as in LaTeX (nested SVG viewports with percentage sizes and preserveAspectRatio are followed). An equation MathJax cannot read is shown in red as written, with a warning. Characters no font has (emoji, Korean) appear as "?", named in a warning. Pictures from the web are not downloaded (warning); pictures the Markdown names but that were not added show their description (warning); pictures added but not shown are named. fontkit's subsets break fonts whose glyph outlines have odd lengths (Noto's): each font's outlines are padded to four bytes before embedding. |
| Images to PDF | `pdf.from-images` | One page per image, in input order. A4, US Letter or image size (96 px per inch); orientation per image or forced; margins. **JPEG and PNG are embedded unchanged** (no decoding, no re-compression); Exif orientation is applied with the page's drawing matrix, so sideways phone photos come out upright without touching their pixels. WebP, AVIF, GIF and BMP are decoded in the worker and embedded as PNG (with transparency) or JPEG (quality 92), with a warning. |

**Page-range syntax** (shared): `""` = all, `3`, `1-3, 7`, `5-` (to end), `-3` (from start), `4-2` (reversed), `last`.

**Fidelity rules:**
- Load with `updateMetadata: false`. pdf-lib otherwise rewrites Producer and ModDate.
- Prefer editing in place. When pages are copied into a new document (merge, split, reorder), document-level structures are lost: bookmarks, AcroForm fields and structure tags. **The user is warned** whenever the source has them.
- Password-protected and damaged files fail with a message that names the file. pdf-lib parses lazily, so `loadPdf` reads the page tree straight away to surface damage early.
- **Document info is copied as raw PDF objects**, never decoded and re-encoded. PDF 2.0 allows UTF-8 text strings (with a byte-order mark), which pdf-lib's getters misread as PDFDocEncoding ("ï»¿Peter Wyatt") and which make its date getters throw. Where info is shown as text (file info), `decodePdfText` handles UTF-16BE, UTF-16LE and UTF-8 BOMs.
- **A header after a text preamble is still a PDF.** Readers ignore up to 1 KB before `%PDF-x.y` (e.g. print-job comments). Detection accepts text before the header only when the header starts a line *and* the file ends with `startxref`/`%%EOF`, so a note that mentions "%PDF-1.7" stays text.

**Page previews and the page picker** (`src/ui/pdfPreview.ts`, `src/ui/PdfPages.tsx`):
- **PDF.js** (Mozilla, Apache-2.0) draws thumbnails. It is loaded only when a PDF is shown; parsing runs in its own module worker (bundled from this origin, as the CSP requires); thumbnails are drawn on the main thread, one at a time, only when scrolled into view. Documents load one at a time and at most four stay loaded; drawn thumbnails and page counts are kept per file.
- PDF.js and its colour-management module are precached, so previews work offline. Its fonts, CJK character maps and JPEG 2000/JBIG2 decoders are copied into the build (`assets/pdfjs/`) and cached on first use. Nothing is fetched from another origin; a PDF's own JavaScript is never run.
- **Markdown to PDF** writes with Noto fonts copied into the build (`assets/fonts/`, about 0.6 MB a Latin style, 5.7 MB a Japanese weight), cached on first use and fetched only by that tool, and only the Japanese ones when a document needs them.
- The file list shows each PDF's first page and page count. When a page tool (delete, rotate, reorder, split) works on **one** PDF, its pages are shown under the settings: click pages to delete or rotate them (with a rotation preview), drag them or use the arrows to reorder, leave pages out and add them back, or click between pages to split there. The picker writes the same page-range text as the field above it, which stays editable; the two always agree, and range errors are shown with the real page count. With several PDFs the same page numbers apply to each, so they are typed.
- A single PDF result shows a preview of its first 12 pages.
- **Text extraction** (`src/modules/pdf/text.ts`) uses the same PDF.js from the operation's worker, which starts PDF.js's parser worker itself (the same built file as for previews, so it is downloaded and precached once). The parser fetches the character maps and font data from `assets/pdfjs/` itself (`useWorkerFetch`, since a worker has no `document`). Nothing is drawn. Unit tests run PDF.js's legacy build (Node 22 lacks `Promise.try`), aliased in `vite.config.ts`.
- Previews are a convenience: a password-protected or damaged PDF gets a short note, and every tool still works from the text field.

**Library choice and roadmap:** pdf-lib (MIT) handles structural edits well, but it has seen little maintenance since 2021 and its form and annotation support is basic. Phase 3 (annotate, fill forms) will evaluate:
- **PDFium compiled to WASM** (BSD-like) for forms and annotations.
- **MuPDF WASM** is the most capable, but it is **AGPL**. Using it requires a licensing decision.

### 7.2 Images (Phases 1 and 2 — implemented)

| Operation | id | Notes |
|---|---|---|
| Resize | `image.resize` | contain / cover (centre crop) / fill; 0 = auto side; no enlarging unless asked (SVG is always drawn at the size asked for); multi-step halving for quality downscales. |
| Convert | `image.convert` | To PNG / JPEG / WebP / **AVIF**. Reads GIF, BMP and **SVG** too (SVG at 1×–4× its own size). JPEG background fill for transparency. |
| Compress | `image.compress` | Re-encode at lower quality, using the smallest-file encoders by default. Already well-compressed images are kept as they are, unless their metadata has to be removed (then they are re-encoded and the user is told). |
| Fit on canvas | `image.canvas` | Centres each photo, uncropped, on a canvas of a chosen shape (1:1, 4:5, 3:4, 2:3, 4:3, 3:2, 16:9), filled with a colour or left transparent. Size (longest side, 0 = the photo's own), margin, trimming a plain border first, a maximum file size. See below. |
| Add a watermark | `image.watermark` | Text or a logo (an image setting, below) in a corner, the centre, or repeated diagonally across the picture; size as a share of the shorter side, opacity, text colour with an outline. See below. |
| Replace a plain background | `image.background` | The plain backdrop of product photos becomes a colour (pure white by default, as Amazon asks) or transparent (a JPEG is then saved as PNG); tolerance, gaps inside the subject, smooth edges. Photos without a plain backdrop are left as they were, with a warning. See below. |
| Find duplicate photos | `image.duplicates` | Groups identical files and the same picture at another size, quality or format (or, if asked, near-identical shots); outputs the photos without the extra copies, only the copies, or a CSV/JSON list. See below. |
| Remove photo metadata | `image.strip-metadata` | **Lossless**: removes metadata from JPEG, PNG and WebP without decoding or re-encoding (see below). |

**Decoding:** `createImageBitmap` in the worker (fast, native, applies EXIF orientation).

**HEIC (iPhone photos)** is read by resize, convert, compress, Images to PDF and Combine (not by lossless metadata removal). **The default build ships no HEVC decoder** (HEVC is patent-encumbered; README, "HEIC and patents"). `decode.ts` tries, in order:
1. the browser's image decoder (`createImageBitmap`: Safari);
2. the platform's HEVC decoder through **WebCodecs** (`webcodecsHeic.ts`: Chrome and Edge on most Mac, Windows and Android devices). `heif.ts` reads the HEIF container: items (`iinf`), their bytes (`iloc`, in the file or `idat`), references (`iref` `dimg`: a grid's tiles, in order), and properties through `ipma` (`hvcC`, `ispe`, `clap`, `irot`, `imir`). The decoder is configured from the tiles' `hvcC` (the codec string follows ISO/IEC 14496-15 Annex E, e.g. `hvc1.1.6.L93.B0`); each tile is one keyframe, matched back to its grid position by timestamp; then `clap`, `irot` (anti-clockwise) and `imir` apply in listed order. `imir` axis 0 flips top to bottom, as libheif reads it. Checked in `heif.test.ts` against libheif on four synthetic photos (one picture with a crop, a rotated one, and two hand-built iPhone-style grids with crop, rotation and mirroring), with **ffmpeg** decoding exactly the bytes the browser would get, and a software canvas;
3. **libheif with libde265** (libheif-js 1.23, WebAssembly, **LGPL-3.0**), only in builds made with `HEIC_DECODER=libheif`, loaded in the worker only when needed and cached on first use (2 MB). The build copies libheif-js's file **unmodified** to `assets/vendor/libheif-js-<version>/libheif-bundle.js`, with its licence texts, and `heic.ts` loads it by URL, so it stays separate from the app's code and can be replaced (checked byte for byte by `e2e/legal.libheif.spec.ts`). Versions, from the compiled code itself: libheif 1.23.5, libde265 1.0.15.

Otherwise the photo fails with a message naming browsers that can open it; the file list shows the same message as soon as a HEIC photo is added (`heicSupport.ts` asks the browser with a tiny HEIC sample and `VideoDecoder.isConfigSupported`). The e2e tests run both builds; CI's Chromium has no HEVC decoder, so the WebCodecs branch is covered by the unit tests. **Colour (`colour.ts`).** iPhones take photos in Display P3 and declare it in the container ('colr': an ICC profile, or 'nclx' codes). Decoded through WebCodecs or libheif, the pixels come out as stored, so the photo's profile is applied: the transfer curve is decoded, the primaries converted through CIE XYZ (D50, Bradford adaptation), colours outside sRGB clipped (relative colorimetric, as browsers do), and the sRGB curve applied, with lookup tables. Supported: matrix/TRC ICC profiles (v2 and v4; 'curv' and 'para' curves) and 'nclx' BT.709, Display P3 and BT.2020 primaries with SDR transfers; LUT-based profiles and HDR transfers (PQ, HLG) are left as they are. The container's profile wins over the stream's, but when the HEVC stream itself declares wide-gamut primaries the browser has already converted while drawing, so nothing more is done. Checked against **LittleCMS**: 129 colours through a Display P3 profile match within 1/255, and two wide-colour test photos (ICC and 'nclx') decode within a few levels of LittleCMS's values. Output is sRGB, like every other image the app writes.

**SVG** is read by resize and convert, and drawn into pixels at the size the step asks for, so it stays sharp: Resize draws it at exactly the box (`fill` stretches it with `preserveAspectRatio="none"`), Convert at its own size times the "SVG size" setting (1×–4×). Neither enlarging rule applies, since a vector image loses nothing by being drawn larger; the longest side is capped at 16,384 px, with a warning.
- *Detection* (`core/svgRoot.ts`): a text file whose root element, after the XML prolog, is `<svg>` is an SVG whatever its name. The prolog may hold the XML declaration and other processing instructions, comments of any length and a DOCTYPE with an internal subset, as Adobe Illustrator writes; up to 64 KB is read to get past it. SVG is no longer offered the data tools (they took it as XML).
- *Size* (`modules/image/svg.ts`): the root's `width` and `height` in CSS pixels (px, pt, pc, in, cm, mm, Q), or what the `viewBox` implies for a missing or relative one; with neither, 300 × 150, as browsers do, with a warning. The copy that is drawn has its `width` and `height` set to the target, a `viewBox` added when missing so the drawing scales rather than being cut off, and its declared encoding (read from the XML declaration or a byte-order mark) rewritten as UTF-8.
- *Drawing* (`svgRender.ts`): browsers draw SVG only on the page (`createImageBitmap` refuses it in workers), so the operation worker posts `render-svg` to the page (`core/worker/pool.ts`), which draws it as an `<img>` from a `blob:` URL onto an `OffscreenCanvas` and transfers the `ImageBitmap` back. Drawn as an image, the SVG's scripts never run and it loads nothing outside itself (external images, fonts and stylesheets are missing from the result, with a warning when the SVG refers to any). The rest of the step (crop, encode) runs in the worker as for any image.
- *File info* gives an SVG's size, and whether it holds scripts or refers to other files.

**File info** reads HEIC photos without decoding them: size, camera, date taken and **whether GPS location is embedded**, from the EXIF item (linked to the primary image by 'cdsc'); orientation as the EXIF number matching the HEIF rotation and mirroring (what viewers apply); and the colour profile.

Limitations: alpha (auxiliary images) and overlay ('iovl') or identity ('iden') derived images are not supported; EXIF (camera, GPS) is not carried into converted output, which is the private default. "Same format" output for HEIC is JPEG, since HEIC can't be written. Header sizes come from the primary item's `ispe` and `clap` properties (through `pitm` and `ipma`), not the first `ispe` box, which in iPhone photos belongs to a tile. HEVC decoding may be covered by patents in some countries; the decoder runs only on the user's device.

**Encoders:** a per-operation **Encoder** setting: *Fast* (the browser's canvas encoder) or *Smallest files* (WebAssembly: MozJPEG, OxiPNG; jSquash builds, Apache-2.0). AVIF has no canvas encoder anywhere, so it always uses libavif. Measured in Chromium on a 3000×2000 photo-like image (synthetic, generated with PIL: blurred shapes, gradients, grain), quality 70:

| Output | Fast (browser) | Smallest (WebAssembly) |
|---|---|---|
| JPEG | 268 KB, 0.23 s | **171 KB (−36%)**, 0.84 s (MozJPEG) |
| WebP | 117 KB, 0.83 s | 117 KB, 1.33 s (libwebp — no gain) |
| AVIF | — | **96 KB**, 5.4 s (libavif) |
| PNG | 9,395 KB, 0.83 s | **5,700 KB (−39%)**, 9.4 s (OxiPNG) |

- WebAssembly encoders are **smaller, not faster**. Compress defaults to *Smallest*; Resize and Convert default to *Fast*.
- Chromium's canvas WebP encoder already is libwebp, so for WebP *Smallest* uses the browser encoder when it can. The WASM build is used only where the browser cannot write WebP (Safari), which previously was an error.
- Codecs are separate WASM files (0.16–3.5 MB), downloaded on first use and then cached for offline use (§5.4). Multi-threaded builds need cross-origin isolation, which GitHub Pages can't provide, so the single-threaded builds are used.
- The CSP allows `'wasm-unsafe-eval'` (§6), which permits compiling WebAssembly, not `eval()`.

**Lossless metadata removal** (`stripMetadata.ts`): works on the container only (JPEG segments, PNG chunks, WebP RIFF chunks), so the compressed image data is byte-for-byte unchanged.
- **Removed:** EXIF (GPS, camera, dates, thumbnails), **embedded thumbnails in JFIF and JFXX segments** (a thumbnail is a small copy of the photo as taken, so it can show what an edit removed), XMP, IPTC/Photoshop, comments, PNG text and time chunks, and unknown ancillary chunks that could carry private data.
- **Kept:** everything needed to decode and display the image as intended. That includes JFIF (without its thumbnail), Adobe APP14 (colour transform), quantisation and Huffman tables, PNG gamma/chromaticity/sRGB/physical size/transparency, and APNG animation chunks.
- **Orientation** is kept by default, rewritten as a minimal EXIF block that contains nothing else; otherwise phone photos turn sideways. The **colour profile** is kept by default. Both can be removed.
- WebP's VP8X feature flags and the RIFF size are rewritten to match what remains.
- The result reports, per category, what was removed ("Removed GPS location."). Files with no metadata are returned unchanged.

**Fidelity rules:**
- EXIF orientation is applied on decode (`imageOrientation: 'from-image'`), so outputs display upright.
- **JPEG → JPEG keeps EXIF and ICC profile segments.** Canvas encoding drops them, so they are copied over at byte level (`jpegMetadata.ts`). The orientation tag is reset to 1, because the pixels are already rotated. **The EXIF thumbnail is removed** (IFD1 unlinked, its bytes and the thumbnail image zeroed in place so other offsets stay valid): it would still show the original, uncropped photo. When an ICC profile is kept, decoding uses `colorSpaceConversion: 'none'` so the pixels stay in the profile's colour space.
- Other format pairs: metadata is not carried over yet, and the user is warned.
- Browsers that cannot encode a requested format with canvas silently return PNG. This is detected and the WebAssembly encoder is used instead, with a note.

**Fit on canvas** (`canvasLayout.ts`, pure and unit-tested; drawn by `canvas.ts`):
- *Placement:* the photo is scaled to fit inside the canvas less its margin (the same fraction on every side) and centred. With a size, the canvas's longest side is that size; a photo that would have to be enlarged keeps its own size and the canvas shrinks around it, unless "Enlarge" is on (small photos never end up as a speck on a big canvas). Without a size, the canvas is the smallest of that shape that holds the photo and its margin. Canvases are capped at 16,384 px a side, with a warning.
- *Trimming a plain border:* the border colour is the corners' colour when all four agree within 24 levels per channel (JPEG noise), or transparency when all four are transparent; rows and columns made only of it are removed. When the corners differ there is no plain border and nothing is trimmed; a picture of one colour is left whole, with a warning.
- *Maximum file size:* the file is first encoded at the quality asked for; if it is too large, the highest quality that fits is found by halving the range between it and 40% (at most seven encodes, EXIF included in the size). Below 40% JPEG and WebP look blocky, so if even that is too large the smallest attempt is kept and the user is told. PNG has no quality, so the limit is not applied, with a warning. The message gives the limit as it was set ("1,060 KB").
- Metadata defaults to **Remove**: product photos taken at home often carry their GPS location. Output defaults to JPEG on white.

**Add a watermark** (`watermarkLayout.ts`, pure and unit-tested; drawn by `canvas.ts` after any resizing, before encoding):
- *Text or logo.* Text is drawn bold in the browser's sans-serif at the chosen colour, with a thin outline in the opposite tone (dark for light colours, light for dark) so it reads on any photo. A logo is a PNG, JPEG or WebP of at most 1 MB, chosen in the form and kept as a `data:` URL in an **image setting** (`type: 'image'`, `core/types.ts`): settings are strings, so saved workflows, their export and import carry the logo with no other change. Image settings accept only base64 PNG, JPEG or WebP `data:` URLs within the size; the form refuses other files before reading them. The worker decodes the URL itself (`dataUrlToBlob`), since the CSP doesn't let `fetch` read `data:` URLs.
- *Where.* A corner (3% of the shorter side from the edges) or the centre, shrunk if wider than the picture; or **repeated across the picture**: rows rising at 30°, each row shifted by half a step, covering the whole picture whatever its shape. That is the hardest to crop or paint out, and what a copy of an ID card needs.
- *Size* is the mark's height as a share of the picture's shorter side, so a batch of different sizes looks alike. *Opacity* applies to text and logo.
- *Settings that depend on each other.* A setting's `validate` may look at the step's other settings: the text is required only for a text watermark, the logo only for a logo one, and Run says which is missing.
- Pages: `/tools/add-watermark`, `/tools/add-logo-to-photos` (logo preset), and `/tools/watermark-id-card` (text repeated across the picture, metadata removed), which suggests writing who a copy is for, what for, and the date.

**Replace a plain background** (`background.ts`, pure and unit-tested; run by `canvas.ts` on the decoded photo, before encoding). Colour keying, not a segmentation model: nothing to download, nothing invented, and predictable on what shops ask for, a product on a plain backdrop. Colour difference is the largest of the three channel differences; the tolerance is a share of 255 (12% ≈ 31 by default).
- *Backdrop colours* come from the outermost ring of pixels, grouped greedily within the tolerance. The most common group is the backdrop; other groups covering at least 5% of the edges join only if they are within 2× the tolerance of one already in and of the main colour, so the steps of a paper sweep join and a product touching the edge does not.
- *The backdrop* is a flood fill (4-connected) from the edges through pixels within the tolerance of a backdrop colour. Optionally, enclosed areas (inside a mug handle) join if they match within half the tolerance and cover at least 0.02% of the picture, so highlights and white labels stay. Specks (groups under 0.05% of the picture) on the backdrop are removed.
- *Not plain:* the photo is left as it was, with a warning, when the backdrop colours cover less than 75% of the edges, or when the backdrop found is textured (mean difference between neighbouring pixels above 6, or 20% of the tolerance): a carpet, a room, a pattern.
- *Smooth edges:* each outline pixel is taken as a mix of the nearest subject colour inside it (within 2 pixels) and the backdrop's, C = a·F + (1 − a)·B; a comes from projecting C − B onto F − B, and the colour is replaced by B + (C − B)/a, so no grey or coloured fringe is left on the new background.
- *Calibration:* on 16 real photos in `test/corpus` (camera and Unsplash), 13 ordinary scenes are refused as not plain; a studio render on a plain backdrop is cut out cleanly, and two scenes against near-black night or a dark room are keyed out (which is what the tool is for). Soft shadows need a higher tolerance; a near-white product on a white backdrop needs a darker or coloured backdrop. Roadmap: an optional on-device segmentation model for busy backgrounds, and keeping a soft shadow.

**Find duplicate photos** (`duplicates.ts`, pure and unit-tested; `findDuplicates.ts` decodes in the worker):
- *Fingerprint.* Each photo's SHA-256, so identical files always match (and ones that can't be decoded still do); a **perceptual signature**: the photo drawn at most 256 pixels a side, averaged into 32 × 32 grey levels (transparency over white), and its 63 lowest frequencies but the average (a discrete cosine transform, as pHash takes); its average colour; and its upright size.
- *Comparing.* Two signatures are compared by their **correlation** (the cosine similarity of their frequencies), not by pHash's bits: a bit per frequency ("above the median") flips for frequencies near the median from one copy to the next (two sizes of our own icon differed in 8 of 63 bits; their correlation is 1.000). The same picture: correlation ≥ 0.98, average colours within 10 of 255, aspect ratios within 2%. Near-identical shots: ≥ 0.80, 28, 5%. A picture of (nearly) one colour has no shape to compare, so plain pictures match by colour alone, and never match a photo. Calibrated on the real photos of `test/corpus`, which the unit test re-checks: copies at ½ and ¼ size, resaved at JPEG quality 50, score ≥ 0.999; the 120 pairs of different photos ≤ 0.69. A photo moved by 3.5% of its width scores about 0.95, by 6% 0.85, by 10% 0.64; a 10% crop 0.97; a black-and-white copy fails on colour.
- *Groups.* Photos that match, directly or through another copy, form a group (union-find over every pair, cheapest checks first; signatures have length 1, so their correlation is a dot product: 5,000 photos are 12.5 million pairs, about 1.6 s at worst, when every pair has the same colours and shape, against minutes to decode them). Of each, the photo kept is the one with the most pixels, then the largest file, then the first; or the first in the list.
- *Result.* The photos without the extra copies (the default), only the extra copies (to check them), or a list: one row per copy with its group, name, whether it is kept, how it matches the one kept (identical file, same picture, similar), its size in pixels and its bytes. Files are never changed: the browser can't delete anything, and the user decides what to do with the originals. Takes two photos or more.
- Pages: `/tools/remove-duplicate-photos`, `/tools/find-similar-photos` (near-identical shots), `/tools/list-duplicate-photos` (the list).

**Marketplace presets** (`src/landing/marketplaces.ts`): Fit on canvas set for Shopee, Tokopedia, Lazada, TikTok Shop, Amazon and Etsy, each with its own landing page (`/tools/shopee-product-image-size`, …), listed in the directory under "Photos for online shops". Marketplaces change their rules and rarely publish them in one place, and sellers' guides disagree, so each preset is a conservative JPEG that satisfies every figure in its sources: the size, the file-size limit, and for Amazon's main image a pure white background with plain borders trimmed and a 2% margin (the product must fill about 85%). Presets are square unless they say otherwise: Shopee has two pages, square (1280 × 1280, its largest) and 3:4 portrait (960 × 1280, which it suggests), each with a question on which to choose. Each entry records what its sources say, the sources (marking the marketplace's own help pages), and the day they were read; `marketplaces.test.ts` fails a year after that day, as a reminder to read them again. The pages say the figures' origin and date, and that Unsent is not affiliated with the marketplace.

**Roadmap:** HEIC input (needs a licensing review, because of patents); JPEG XL once browsers ship it.

### 7.3 Archives (Phase 2 — implemented)

| Operation | id | Notes |
|---|---|---|
| Create ZIP | `archive.create` | Any files. Keeps folder paths (`a/b.txt`) and modification dates. "Automatic" compression stores PNG/JPEG/WebP/ZIP and deflates everything else; also "smallest" and "no compression". Duplicate names become `name (2).ext`. |
| Extract ZIP | `archive.extract` | Outputs are `dynamic` and their kinds are detected per file. Optional flattening; skips `__MACOSX`, `.DS_Store`, `Thumbs.db` by default. |
| List ZIP contents | `archive.inspect` | CSV/JSON report: path, size, compressed size, ratio, method, date, CRC-32, encrypted, unsafe path. Nothing is inflated. |

**Safety rules** (all checked against the central directory **before** inflating):
- **Zip slip:** `..`, absolute paths, drive letters and backslashes are normalised (`../../evil.sh` → `evil.sh`), with a warning.
- **Zip bombs:** refuse archives that expand past 2 GB (the browser holds output in memory), or past 50 MB at more than 200:1.
- **Encrypted entries** and **ZIP64** (over 4 GB or 65,535 entries) fail with a clear message. Neither is supported yet.
- Archives are read by our own central-directory reader (`zipReader.ts`) for metadata; fflate inflates the data. Only the wanted entries are inflated.

Roadmap: ZIP64, encrypted ZIP (AES), streaming extraction to a folder via the File System Access API, `.tar`/`.gz` (fflate supports gzip).

### 7.4 Data (Phase 2 — implemented)

| Operation | id | Notes |
|---|---|---|
| Convert data files | `data.convert` | Excel (XLSX) ↔ CSV ↔ JSON ↔ XML ↔ YAML in any direction. Converting to the same format reformats (indentation, minify, delimiter). Excel input: pick a sheet by name or number. |
| Excel sheets to CSV | `data.split-sheets` | Every sheet of a workbook to its own CSV or JSON file; hidden sheets optional. |
| Combine into one Excel workbook | `data.combine-workbook` | Several CSV/JSON/XML/YAML/Excel files → one workbook, a sheet per file. |
| Edit columns | `data.columns` | For product lists before a marketplace upload. Keep only the listed columns, in the listed order, or remove them; rename with `Name > New name`. Columns are found by exact name, then ignoring case and spaces, then by number; a name that isn't there is refused, listing the columns that are. Also: remove extra spaces, empty rows, and duplicate rows (by one column such as SKU, compared ignoring case and spaces, or by the whole row); the first of each is kept and rows with an empty key are always kept. Values are copied as text and never typed, so `00123` and `1.50` stay as written; a CSV keeps its delimiter and BOM. Excel: one chosen sheet, written as a one-sheet workbook. |

**Model:** every format parses into plain JSON values and serialises from them (`model.ts`, pure and unit-tested). Libraries: papaparse (CSV), fast-xml-parser (XML), yaml. All load lazily in the worker.

**Fidelity rules:**
- **Conservative typing.** Only values that read back identically become numbers or booleans: `00123`, `1.50` and 20-digit IDs stay text.
- **CSV columns are typed as a whole.** One `00123` keeps the whole ZIP-code column as text, so a column never mixes types. Empty cells in typed columns become `null`. Typing can be turned off.
- CSV input: delimiter auto-detected (`,` `;` tab `|`); UTF-8/UTF-16 BOMs handled. Blank or duplicate headers become unique (`column3`, `a_2`). Rows of empty cells are kept.
- CSV output: nested data is flattened to dotted columns (`address.city`), with a warning. For documents shaped like `{catalog: {book: [...]}}`, the rows are found automatically and the path used is reported. Options: delimiter (`;` for European Excel), header, UTF-8 BOM for Excel.
- CSV → JSON can optionally **unflatten** dotted columns back into nested objects (round-trips the above).
- XML: attributes become `@name` (listed before child elements); text alongside attributes becomes `#text`. XML output always has a single root (`root` by default, configurable), arrays become repeated elements, and invalid element names are adjusted with a warning.
- YAML: multi-document files become a list, with a warning.
- Parse errors name the file and say what's wrong (with a line number for XML).

**Excel (XLSX)** — `src/modules/data/xlsx.ts`, our own reader and writer on top of fflate and fast-xml-parser:
- *Why not a library:* SheetJS on npm is frozen at 0.18.5, which has published vulnerabilities (newer builds are only distributed outside npm), and ExcelJS is ~20 MB and hasn't been released since 2023. Reading values and writing clean tables is a well-bounded subset of the format.
- *Detection:* an XLSX file is a ZIP, so it is recognised by `xl/workbook.xml` in the ZIP's central directory, which is read from the end of the file. Producers don't reliably write `[Content_Types].xml` first: openpyxl and LibreOffice both write it last.
- *Reading:* shared, inline and rich-text strings; numbers rounded to Excel's 15 significant digits (0.1+0.2 → 0.3, as Excel shows it); booleans; error cells kept as text (#N/A), with a warning; cached formula results (formulas with no saved result → empty cells and a warning); sheet names and visibility; **merged ranges as Excel shows them** (only the top-left cell has a value; a value hidden under a merge is left out, with a warning); hidden rows and columns are included, as their data is part of the sheet; sparse cells placed by reference; trailing empty rows and columns trimmed.
- *Dates:* detected from the cell's number format (built-in ids and custom codes, ignoring quoted text and colour/locale sections) and written as ISO 8601 dates, times or date-times. The 1904 date system and Excel's 1900 leap-year bug are handled.
- *Safety:* sizes are checked against the ZIP directory before inflating (1 GB limit); encrypted parts are refused; any part with a `<!DOCTYPE` is refused, which rules out entity-expansion attacks; only `.xml`/`.rels` parts are inflated. Macros (`.xlsm`) are never executed: only cell values are read.
- *Writing:* strings are always written as inline text, so "00123" keeps its zeros and "=HYPERLINK(…)" can never run as a formula. This makes XLSX output safer than CSV for Excel users. Numbers and booleans are real Excel values. The header row is bold, frozen and has filter buttons, and columns are sized to fit. Sheet names are fixed to Excel's rules (31 characters, no `[]:*?/\`, unique, not "History"). Control characters are removed and cells are cut at 32,767 characters, each with a warning. Row and column limits are enforced.
- *Excel → CSV* passes the grid through untouched (blank header cells stay blank). Other targets go through the JSON model, using the header row as keys.
- *Verified against independent implementations:* the test corpus (`src/modules/data/fixtures/`, generated by `scripts/make-xlsx-fixtures.py`) has workbooks from **openpyxl** and **LibreOffice**. CI opens our output with **openpyxl** and checks values, text/number cell types, bold header, frozen pane and filter range. During development, our output was also opened in **LibreOffice**.
- *Real-world corpus:* 18 workbooks in `test/corpus/xlsx/` (dates and times, numbers stored as text, merged cells, hidden and frozen rows and columns, protected sheets, a 32,000-row sheet) are compared with openpyxl cell for cell in CI, and each survives a round trip through our writer.
- *Not yet:* legacy `.xls` (BIFF), password-protected (encrypted) workbooks, writing dates as Excel dates (they are written as ISO text), and formulas and formatting beyond the header.

Roadmap: JSON Schema validation; query/filter (JSONPath); `.xls` import.

### 7.5 Files (Phase 2 — implemented)

| Operation | id | Notes |
|---|---|---|
| Batch rename | `file.rename` | Pattern tokens `{name} {ext} {n} {n:3} {date} {time} {type}`; find/replace (plain or regex) on `{name}`; case: keep / lower / UPPER / web-safe-slug. Folder paths are kept, characters invalid on any OS are replaced, collisions get ` (2)`. Bytes are not copied or re-encoded. |
| Rename from a list | `file.rename-from-list` | Photos (or any files) and one CSV or Excel list: each file named in one column gets the name in another, e.g. `IMG_0412.jpg` → `MUG-RED.jpg`. The columns are found automatically (the one holding the most file names, then the first other column) or named. Names match ignoring case and folders, with or without the extension; the first row wins for a name listed twice. A product with several photos gets `SKU.jpg`, `SKU-2.jpg`, …; the extension is kept; files not in the list are kept or left out. The list itself is not in the output. Offered when photos and one list are dropped together. |
| Checksums | `file.hash` | SHA-256/512/384/1, MD5 and CRC-32, **streamed**: files are read chunk by chunk (`Blob.stream()`) into incremental WebAssembly hashers (hash-wasm, MIT), so memory stays constant for multi-GB files. Progress is reported by bytes, including inside a single file, and hashing can be cancelled mid-file. Output is a `sha256sum -c`-compatible `SHA256SUMS.txt`, or a CSV/JSON report that can verify against a pasted expected value. |
| File info | `file.info` | One row per file: true type, MIME, **whether the extension matches the content**, size and date. Images: dimensions read from headers (no decoding, works on huge images). JPEG and HEIC: camera, date taken, orientation, **GPS present** (HEIC also: colour profile). MP4 and MOV: dimensions as shown, duration, video and audio codec, rotation. M4A, MP3 and WAV: duration, codec, sample rate, channels. PDF: pages, title, author, producer, encrypted. ZIP: entries, uncompressed size. Text: encoding, lines, line endings. Warns about disguised files and about photos that reveal location. |

Hashing used to rely on WebCrypto, which needs the whole file in one buffer and fails for files of a few GB; it no longer does. e2e coverage: a 512 MB file built in the browser hashes to the same SHA-256 as Node's, with progress shown mid-file.

### 7.6 Video and audio (implemented)

| Operation | id | Notes |
|---|---|---|
| Merge videos | `video.merge` | Joins MP4 (also M4V) and MOV clips into one, in the order shown. What matches is copied, packet for packet; what differs is re-encoded (or, with *Stop*, refused with the difference named). The result is MP4, or MOV when the first clip is MOV. |
| Trim video | `video.trim` | From a start to an end time (`1:30`, `90`, `1:02:03`; end empty for the rest). *Fast*: copied from the key frame at or before the start, the frames before the start hidden by the edit list. *Exact*: the picture re-encoded from the start frame, the sound still copied. |
| Extract audio | `video.extract-audio` | The video's sound, copied into M4A (AAC, MP3, Opus, FLAC, ALAC…), or WAV for little-endian PCM (cameras). |
| Merge audio files | `audio.merge` | M4A, MP3 and WAV, as Merge videos; MP3s that need re-encoding are saved as M4A (browsers can't write MP3). |
| Trim audio | `audio.trim` | M4A: copied, cut between packets (≈21 ms), the priming hidden by the edit list. MP3: cut between frames (26 ms), as MP3 cutters do. WAV: cut to the sample. |

**Built on Mediabunny** (MPL-2.0), which reads and writes MP4, MOV, MP3 and WAV, and drives the browser's decoders and encoders (WebCodecs). Unsent ships no codec: copying decodes nothing, and re-encoding uses the browser's own encoders, as HEIC decoding does (§7.2), so no patent-encumbered code is distributed. Trimming and extracting are Mediabunny conversions (`trim.ts`); MP3 trims are cut by Unsent, since Mediabunny keeps frames before the start for the bit reservoir that MP3 can't hide.

**Merging (`merge.ts`).** Each file is read (packet headers only) and the files compared, the picture and the sound separately: an MP4 track has one sample description, so a track can be copied only if every clip has the same codec, coded size, rotation and exact decoder configuration (`avcC`/`hvcC`), or for sound the same codec, sample rate, channels and configuration. Clips from one phone, camera or app match: the common case, copied without loss in seconds.

- **Re-encoding only what differs.** If the pictures differ, every frame is decoded, drawn upright (the clip's rotation applied) and fitted inside the first clip's size as shown, black around other shapes, and encoded: the first clip's codec if the browser can encode it, else H.264, HEVC, VP9 or AV1, in that order. If the sound differs, it is decoded, converted to the first sound's rate and channels (`resample.ts`: channel mixing, and linear interpolation carried across the edges of decoded pieces) and encoded as AAC where the browser can (Safari; Chrome and Edge on Windows and Mac), else Opus at 48 kHz; WAV takes 16-bit PCM. Clips without sound get silence for their length. Picture and sound are decided separately: a clip of another size keeps its sound copied. The result's notes say what was re-encoded and why.
- **What the browser can't do.** Re-encoding needs a decoder for every clip (HEVC isn't decodable in every browser: the clip and the format are named) and an encoder; when either is missing, the message says which and suggests browsers that have them.
- **Timing.** Each clip starts where the previous one ended (for video clips, where its picture ended). Packets are shifted, never rewritten, and video and audio are interleaved by time.
- **Joins.** AAC starts with a priming packet before time zero, and MP3 with an encoder-delay frame, both hidden by the file. For the first file it is kept, and hidden again; for later files, sound that starts before the previous file's sound ended is dropped (copying) or cut off (re-encoding), so sound doesn't overlap at the joins (≈21–26 ms per join, inaudible).
- **Memory.** The output is written as it is produced, in 4 MB chunks, to the output writer, which may be on disk (OPFS, §5.3). `fastStart: 'reserve'` reserves room for the index at the start of the file (sized from packet counts), so the result plays while downloading, without holding the whole video in memory. For this, output writers have positional writes (`writeAt`): OPFS writes at an offset, the in-memory writer patches its parts. M4A results get the `M4A ` brand, so they are recognised as sound.
- **Privacy.** Only the audio and video tracks are copied: location, device and other metadata tags are not (in every operation), and other tracks (subtitles, timecode) are left out with a warning.
- **Preview.** A single video or sound result is shown in a `<video>` or `<audio>` player (CSP: `media-src 'self' blob:`).

**Tests.** Reproducible fixtures (`scripts/make-video-fixtures.sh`, ffmpeg with x264, x265, AAC and LAME: MP4, MOV, portrait HEVC, clips differing in size, rotation, sound and settings, a 4-second clip with a key frame every second, and M4A, MP3 and WAV tones). Unit tests check with ffmpeg (required in CI) that copied packets' MD5s equal the inputs' (less the dropped priming packets) for merged videos, merged M4A and MP3, extracted sound and fast trims, that merged WAV holds the same samples, and that every result decodes without errors; also rotation kept, location tags not copied, detection, time parsing, the resampler, and the messages for files that differ or times outside the file. Node has no WebCodecs, so re-encoding is tested in Chromium (e2e): different size, rotation, sound and no sound, exact trims and MP3s that differ, each result read back with Mediabunny and, where ffmpeg is installed, decoded by it without a complaint. The CI Chromium has no AAC encoder, so there the sound is re-encoded as Opus.

### 7.7 Later modules

| Module | Operations | Libraries |
|---|---|---|
| Documents | Markdown editor/preview, text extraction | markdown-it, PDF.js text layer |

### 7.8 Hard modules (separate fidelity suites)

| Module | Approach | Risks |
|---|---|---|
| Media | WebCodecs for encode and decode, plus Mediabunny for muxing (used for merging, trimming and extracting sound, §7.6) | Codec availability differs by browser. ffmpeg.wasm is large, slow and GPL/LGPL. Patent-encumbered codecs. |
| Office | LibreOffice WASM, desktop build only | Download size, memory, layout fidelity |

## 8. Quality strategy

| Layer | Tooling | What it proves |
|---|---|---|
| Unit | Vitest (Node) | Registry, params, detection (binary and text), page ranges, resize geometry, JPEG segment surgery, EXIF summary, image headers, pipeline semantics (type-checking incl. dynamic kinds, concurrency, per-file failure, abort), ZIP naming, ZIP directory reading, path sanitising, data model (typing, flatten/unflatten, table finding, XML naming), rename patterns, MD5/CRC-32/SHA test vectors |
| Module fidelity | Vitest + real documents and archives | PDF page order, rotation, metadata round-trip, structure preservation; ZIP round-trip of paths/dates/types, zip slip, zip bomb, encrypted entries; CSV/JSON/XML/YAML round-trips, leading zeros, BOMs, UTF-16, malformed input |
| End-to-end | Playwright on the **production build** (with CSP, service worker and pre-rendered pages) served under `/unsent/` by a GitHub-Pages-like static server (extensionless `.html`, no SPA fallback) | Real workers and canvas codecs; 5×4000×3000 batch → WebP ZIP; EXIF kept, orientation applied, tag reset; metadata stripping; offline reload; no external requests; deep links; CSV → JSON with preview; ZIP create → extract with traversal and junk; disguised file detection; checksums; rename → ZIP recipe; landing pages: static HTML content, structured data, rendering without JavaScript, clean hydration, presets, client navigation updating the head, sitemap/robots, 404 suggestions; language copies served pre-rendered in their language, the folder deciding the language, the menu moving to the copy, offline copies; metadata stripping never returns the original; no horizontal scroll at phone width |

**Real-world corpus (`test/corpus/`, see its README for sources):** files people actually have, run in CI by `src/corpus.test.ts` and `e2e/corpus.spec.ts`.
- *PDF (12):* PDF 2.0 examples (UTF-8 strings, offset header, incremental save, page-level output intents) and documents with bookmarks. Every file is detected, rotated in place (bookmarks kept), split (document info byte-identical in every part, bookmark warning when due) and merged.
- *Excel (18):* expected sheets and sizes, spot values (dates, times, ZIP codes, prices as text), merged-cell handling, openpyxl cell-for-cell agreement, writer round trip, conversion to CSV and JSON, a time bound on the 32,000-row file.
- *Photos (3 full, 13 header slices):* large progressive JPEGs with ICC profiles. Headers give the right size; stripping finds nothing to remove and returns the file unchanged; pre-flight flags photos over Safari's canvas limit on iPhone. In Chromium, a 4500×3000 photo resizes to 1620×1080 with its ICC profile intact and converts to WebP. Only header slices are stored for 10 photos to keep the repository small.
- *Camera photos (13):* JPEGs from 13 digital cameras (Canon, Fujifilm, Kodak, Nikon, Olympus, Ricoh, Sanyo, Sony; 1998–2001), in both EXIF byte orders, with EXIF thumbnails (JPEG and uncompressed), comments, IPTC, maker blocks and a JFXX thumbnail. Camera, date and size are read correctly and shown in file info; removing metadata takes all of it out and leaves the picture bit for bit; metadata carried into a resized copy keeps every tag but the thumbnail. In Chromium, a camera photo is stripped and another resized with its camera details.
- *Found and fixed by the corpus:* UTF-8 PDF info crashing split/merge/reorder, the offset-start PDF detected as text, a value hidden under a merged range appearing in Excel output, a JFXX thumbnail surviving metadata removal, and the original photo's EXIF thumbnail carried into resized and cropped copies.
- *Still wanted:* phone photos (GPS, orientation other than upright, HEIC), workbooks saved by Microsoft Excel, damaged files, PDF/A, CMYK JPEGs, 16-bit PNGs and animated GIFs.

## 9. Business model: free and open source

Unsent is free software (MPL-2.0), and **every feature is free**: no tiers, no accounts, no watermarks, no sign-up and no limits beyond the device's own. Decided on 2 December 2026 for the whole family (Unsent, Unsaid and Intact). It replaces an earlier plan of Pro and Team tiers.

- **Why it can be free:** processing happens on the user's device and the site is static, so serving another user costs nothing. GitHub Pages hosts it at no cost.
- **Organisations that want a "privacy-guaranteed" deployment** host their own copy: the build is a folder of static files (Deploying, in the README), and a host that can send headers adds `frame-ancestors` and long-lived caching. Nothing in the code depends on the family's address except the handoffs, which a copy elsewhere simply doesn't offer (§4.2).
- **What used to be "Pro" is in the free app:** large batches (§4.3, memory pre-flight), saved workflows and their library (§4.4), and saving to a folder (§4.5).
- **A desktop build (Tauri)**, Phase 4, would be free too: fewer memory limits, native file access, Office conversion.
- **What keeps it going** is contributions to the open-source repository, not revenue. The cost to keep down is maintenance: the quality strategy (§8) and the family's shared conventions keep it small.

## 10. Phases

| Phase | Scope | Status |
|---|---|---|
| **1. Core + MVP** | Registry, worker pool, pipeline runner, recipes, PDF (merge, split, rotate, reorder, delete), images (resize, convert, compress), ZIP output, CSP, offline, e2e | **Done** |
| **2a. Modules** | Archives (create, extract, inspect), Data (CSV/JSON/XML/YAML convert), Files (rename, checksums, info); text-format detection; universal operations; dynamic output kinds; result previews; static per-tool HTML | **Done** |
| **2b. Search** | 40 pre-rendered landing pages with presets, canonical URLs, structured data, sitemap and robots.txt | **Done** |
| **2c. Excel** | XLSX read/write (own implementation), sheet export, combine into a workbook, 6 landing pages, openpyxl/LibreOffice-checked corpus | **Done** |
| **2d. Depth** | WASM image encoders (MozJPEG, OxiPNG, libavif; AVIF output), lossless metadata removal, streaming checksums, in-file progress, save to folder, 3 landing pages | **Done** |
| **2e. Library & memory** | IndexedDB library (recipes, history, settings) with Library page, export/import, migration; memory pre-flight with automatic parallelism reduction and canvas-limit checks | **Done** |
| **2f. Corpus** | Real-world PDFs, workbooks and photos in CI; fixes for PDF 2.0 UTF-8 info, offset PDF headers and merged cells | **Done** |
| **2g. Reach** | Results on disk (OPFS) for long batches, with streaming ZIPs and automatic clean-up; camera-photo corpus; thumbnail fixes | **Done** |
| **2j. Gaps** | Combine PDFs and images into one PDF; HEIC input (libheif, synthetic HEIC fixtures); leaving unsaved results asks first for links and Back/Forward (in-page dialog), and the tab's own check for closing or reloading | **Done** |
| **2k. Licences and HEIC** | Third-party notices and Licences page; HEIC decoded by the platform (WebCodecs), libheif only in `HEIC_DECODER=libheif` builds | **Done** |
| **2m. Sister links** | Links to Unsaid as data shared with its CI, checked both ways (inbound against the build, outbound against Unsaid's live sitemap, daily); XML to YAML landing page; links for CSV to XML and YAML, XML to YAML, and CSV and JSON to Excel | **Done** |
| **2n. Family** | Free and open source (§9); handoffs between the family's apps over a BroadcastChannel on their shared origin (§4.2): "Open in Unsaid" for one CSV, JSON, XML or YAML result, "Edit in Intact" for a Word document, and files from Unsaid and Intact received; Intact in the footer | **Done** |
| **2l. HEIC details** | HEIC colour profiles (ICC and nclx) converted to sRGB, checked against LittleCMS; File info reads HEIC camera, date, GPS, orientation and colour profile | **Done** |
| **2q. Page counts** | Aggregate counts per page through GoatCounter, only in builds with `GOATCOUNTER_CODE`; Privacy page with the off switch; Global Privacy Control and Do Not Track honoured (§6.2) | **Done** |
| **2r. Shop photos** | Fit on canvas (`image.canvas`): square and other shapes, margin, trimming plain borders, maximum file size; marketplace presets for Shopee, Tokopedia, Lazada, TikTok Shop, Amazon and Etsy with sources and dates; 7 landing pages | **Done** |
| **2s. Watermarks** | Add a watermark (`image.watermark`): text or logo, corner, centre or repeated across the picture, size, opacity, colour; image settings (`type: 'image'`) kept in saved workflows; settings validated against each other; 3 landing pages including ID card copies | **Done** |
| **2t. Shopee and Lazada, official** | Shopee and Lazada presets checked against their own help pages (they had only sellers' guides): Shopee square at its largest size, 1280 px, and a Shopee 3:4 page (presets may now have a shape); Lazada's figures and sources corrected | **Done** |
| **2u. Duplicate photos** | Find duplicate photos (`image.duplicates`): identical files, the same picture at any size or format, or near-identical shots; keep the largest or the first; the photos, the copies or a list; calibrated on real photos; 3 landing pages | **Done** |
| **2v. Product data** | Edit CSV and Excel columns (`data.columns`): keep, reorder, rename or remove columns, extra spaces, empty and duplicate rows, values kept as written; rename files from a CSV or Excel list (`file.rename-from-list`), numbering a product's photos; 3 landing pages | **Done** |
| **2w. Backgrounds** | Replace a plain background (`image.background`): pure white, any colour or transparent, by colour keying from the edges with soft, decontaminated edges; busy backgrounds detected and left alone; calibrated on the photo corpus; 3 landing pages | **Done** |
| **2x. Pages in each language** | The home page and every tool page pre-rendered in Indonesian and Japanese in a folder per language (`/unsent/ja/tools/merge-pdf`), the folder deciding the language, the menu moving to the copy, `hreflang`/canonical/sitemap alternates for reviewed languages ([i18n-family.md](i18n-family.md) §7) | **Done**; Indonesian and Japanese reviewed and put before search engines |
| 2h. Corpus, continued | Real phone photos with GPS and rotation (JPEG and HEIC); Excel-saved workbooks; damaged files | Next |
| **2i. PDF pages** | Images to PDF (3 landing pages); PDF page thumbnails (PDF.js) in the file list, a click-to-pick page picker for delete, rotate, reorder and split, and a preview of PDF results | **Done** |
| **2o. Video merge** | Lossless MP4/MOV merge with Mediabunny (no codec shipped); MP4/MOV detection and file info; video preview; positional output writes (OPFS); 2 landing pages | **Done** |
| **2p. Video and audio** | Merging clips that differ (re-encoding only the picture or sound that differs, with WebCodecs); trim video (fast or exact) and audio; extract audio; merge audio; M4A, MP3 and WAV detection and file info; audio preview; 5 landing pages | **Done** |
| **2y. PDF to text** | PDF to text (`pdf.to-text`) with PDF.js, which was already shipped for previews: page ranges, lines or joined paragraphs, page markers; CJK text through PDF.js's character maps; checked on the PDF corpus; 1 landing page | **Done** |
| **2z. Markdown to PDF** | Markdown to PDF (`pdf.from-markdown`) with marked, pdf-lib and fontkit, a new `markdown` file kind; Noto fonts copied into the build and cached on first use; pictures added alongside; links, bookmarks, Japanese and Chinese text; 1 landing page | **Done** |
| **2z+. Equations in Markdown to PDF** | LaTeX equations in Markdown typeset with MathJax and drawn as outlines, with their TeX as invisible text; red, as written, when they can't be read | **Done** |
| 3. Depth | Annotate and forms, media metadata, first media operations | |
| 4. Desktop | Tauri build, Office conversion | |

## 11. Open questions
1. ~~**Hosting and headers.**~~ Decided: GitHub Pages, at https://bowo-prasetyo.github.io/unsent/ (the repository was renamed from `files` to `unsent`, so the address names the app; a small `files` repository redirects the old address). Unsent is free and open source, with no custom domain. GitHub Pages cannot send response headers, so the CSP is a `<meta>` tag and `frame-ancestors` (which only works as a header) is not set: a known limitation, low-risk because there are no accounts and nothing is uploaded. Unsent, Unsaid and [Intact](https://github.com/bowo-prasetyo/intact) share the origin `bowo-prasetyo.github.io`, so their storage names are prefixed (`file-studio`, `everyday-tools`, `intact`), and clearing that site's data clears all three.
2. **Licensing:** MuPDF (AGPL) vs. PDFium for Phase 3. HEIC: the default build decodes with the platform's decoders (Safari, WebCodecs) and ships no HEVC decoder; `HEIC_DECODER=libheif` builds add libheif/libde265 with its LGPL obligations addressed (§6.1) and the HEVC patent question left to whoever ships them.
3. ~~**Analytics.**~~ Decided: aggregate page counts that never identify a user, on by default, disclosed on the Privacy page and easy to turn off, through a hosted GoatCounter site (§6.2).
4. ~~**Domain.**~~ Decided: none (see 1). The brand is **Unsent** ([BRAND.md](BRAND.md)). Internal identifiers keep the `file-studio` prefix (§5.3).
