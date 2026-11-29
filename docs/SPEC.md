# Universal File Studio — Product & Technical Specification

Status: **Draft v0.1** · Covers the product direction and the architecture. Phase 1 (core engine, PDF and image modules) is implemented in this repository.

---

## 1. Summary

Universal File Studio is a browser application that handles common file tasks, such as merging PDFs, resizing photos and converting formats, **entirely on the user's device**. People usually visit a different website for each of these tasks, and most of those sites upload the user's files. We offer one place to do them that is private, handles batches and can repeat a saved workflow.

**Positioning:** we do not compete on "does everything". We compete on three things that few competitors combine:

1. **Private.** Files never leave the device, and this can be checked (§6).
2. **Batch.** One operation over hundreds of files, limited only by the device.
3. **Repeatable.** Steps chained into saved recipes that the user runs again.

## 2. Goals and non-goals

### Goals
- Every operation works without a network connection after the first visit.
- Every operation has its own fast, indexable landing page (`/tools/<op>`). These pages are the main acquisition channel.
- One operation definition serves every surface: the tool page, drag-and-drop suggestions, batch runs and recipes.
- Fidelity is a feature: preserve metadata and structure wherever possible, and **say so explicitly** when something is lost.
- The UI stays responsive during heavy work, because all processing runs in Web Workers.

### Non-goals (for now)
- Server-side processing of any kind.
- Office document conversion (DOCX/XLSX/PPTX ↔ PDF). Doing this well in a browser means shipping LibreOffice compiled to WASM (≈50 MB+). Deferred to a possible desktop build (§10, Phase 4).
- Full video transcoding. Deferred to Phase 3, behind its own module and fidelity suite.
- Accounts, cloud sync, collaboration.

## 3. Users and key journeys

| Persona | Journey | What success looks like |
|---|---|---|
| **Searcher** (most traffic) | Googles "merge pdf", lands on `/tools/pdf.merge` | Merges in under 30 s. Sees that nothing was uploaded. Notices the other tools. |
| **Batch worker** | Has 100 product photos for a web shop | Drops them all, loads "Web-ready photos", downloads a ZIP |
| **Repeat user** | Does the same conversion every week | Saves a recipe once and reruns it in two clicks |
| **Privacy-sensitive** (legal, HR, medical) | Handles contracts and IDs | Can verify that no request leaves the device. Can strip EXIF/GPS. |

## 4. Product surface

### 4.1 Universal drop
- Files are identified by **content** (magic bytes), never by extension. `src/core/detect.ts`
- The studio offers only the operations that accept **every** dropped file, `registry.operationsFor(kinds)`.
- Unsupported files are skipped with a visible notice. A mixed selection (for example PDFs and PNGs) gets an explanation instead of an empty list.

### 4.2 Tool pages
- `/tools/<module>.<verb>` (e.g. `/tools/pdf.merge`). Each has its own `<title>`, meta description and H1, and links to every other tool.
- The first step is fixed to the page's operation. Users can add more steps ("Then…") and the page becomes a recipe.
- **SEO requirement (Phase 2):** pre-render each tool page to static HTML at build time, so crawlers and first paint do not depend on JavaScript. Today the pages are client-rendered, with per-page titles set at runtime.

### 4.3 Batch processing
- Each step runs over all of its files with bounded concurrency. The limit is the worker pool size, `min(cores − 1, 4)`.
- **A failure in one file never fails the batch.** Failures are collected per file and shown with the reason.
- Progress is reported per step. Cancelling stops work in progress and discards it.
- Output order matches input order. The user can reorder inputs, which matters for merge.

### 4.4 Recipes (visual workflow)
- A recipe is a **linear** list of `{ opId, params }` steps, serialisable as JSON.
- Recipes are **type-checked before running** (`checkRecipe`). Each step must accept every kind of file the previous step can produce. Errors appear on the step that is wrong, and Run stays disabled.
- Presets ship with the app. User recipes are saved in the browser (localStorage today, IndexedDB in Phase 2).
- **Why linear first:** most users never wire up a node graph. Operations already declare typed inputs and outputs, so a graph editor can be added later on the same engine without a rewrite.

### 4.5 Results
- One output gives a direct download. Several outputs give "Download all (ZIP)" (fflate, store-only for already-compressed formats) plus per-file downloads.
- The total size change is shown, e.g. "88% smaller".
- "Use as new input" feeds the outputs back in for ad-hoc chaining.
- Warnings, such as metadata that could not be carried over, are shown once per run, not once per file.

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
| `cardinality` | `each` (resize), `all-to-one` (merge), `each-to-many` (split) |
| `minInputs` | e.g. merge needs 2 |
| `params: ParamDef[]` | Schema that **generates the settings form** and validates input. Supports `visibleWhen` for conditional fields. |
| `outputKind(input, params)` | Used to type-check recipes before running |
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
- **Known limits to design around:** iOS Safari caps canvas area (~16.7 MP) and per-tab memory. Phase 2 adds a pre-flight memory estimate per operation and processes in smaller chunks when needed.

### 5.3 Storage
- Today: localStorage for saved recipes, with every access guarded.
- Phase 2: IndexedDB for recipes and history; OPFS for spilling large intermediate files during long batches; File System Access API (Chromium) to write results straight to a folder, with ZIP as the fallback.

### 5.4 Offline
- A build-time plugin emits `sw.js`, which precaches every built file. Lazily loaded worker chunks are included. The cache name is a hash of the file list, so each deploy replaces the old cache.
- Navigation requests fall back to the cached app shell, so every route works offline.
- e2e coverage: load once, go offline, reload, merge PDFs.

## 6. Privacy and trust

"Local" must be **verifiable**, not just claimed:

1. **Content-Security-Policy** (injected at build): `default-src 'self'; connect-src 'self'; …`. Even a compromised dependency cannot send data to another origin.
   - Deployments **must** also send `frame-ancestors 'none'` as an HTTP header, because browsers ignore it in `<meta>`.
2. **No third-party scripts, fonts, analytics or ads.** Ads and trackers would contradict the product's core promise. Any future analytics must be self-hosted, aggregate and opt-in.
3. **e2e test** that fails if the page makes any request to another origin during a full workflow.
4. **Metadata control:** image operations offer "Keep where possible / Remove", which strips EXIF including GPS location.
5. **Open-source core** (MPL-2.0), so the claims can be audited.

## 7. Modules

### 7.1 PDF (Phase 1 — implemented)

| Operation | id | Notes |
|---|---|---|
| Merge | `pdf.merge` | Keeps first document's Info dictionary (title, author, keywords, producer, dates). |
| Split | `pdf.split` | Every page, or custom ranges ("1-3, 4-6, 7-"). |
| Rotate | `pdf.rotate` | Cumulative; selected pages. **Edits the file in place**, so forms, bookmarks and tags survive. |
| Reorder / extract | `pdf.reorder` | "3, 1, 2", "last-1" (reverse). |
| Delete pages | `pdf.delete-pages` | In place; refuses to delete every page. |

**Page-range syntax** (shared): `""` = all, `3`, `1-3, 7`, `5-` (to end), `-3` (from start), `4-2` (reversed), `last`.

**Fidelity rules:**
- Load with `updateMetadata: false`. pdf-lib otherwise rewrites Producer and ModDate.
- Prefer editing in place. When pages are copied into a new document (merge, split, reorder), document-level structures are lost: bookmarks, AcroForm fields and structure tags. **The user is warned** whenever the source has them.
- Password-protected and damaged files fail with a message that names the file. pdf-lib parses lazily, so `loadPdf` reads the page tree straight away to surface damage early.

**Library choice and roadmap:** pdf-lib (MIT) handles structural edits well, but it has seen little maintenance since 2021 and its form and annotation support is basic. Phase 3 (annotate, fill forms, render thumbnails) will evaluate:
- **PDF.js** (Apache-2.0) for rendering page thumbnails and previews (needed for visual reordering).
- **PDFium compiled to WASM** (BSD-like) for forms and annotations.
- **MuPDF WASM** is the most capable, but it is **AGPL**. Using it requires a licensing decision.

### 7.2 Images (Phase 1 — implemented)

| Operation | id | Notes |
|---|---|---|
| Resize | `image.resize` | contain / cover (centre crop) / fill; 0 = auto side; no enlarging unless asked; multi-step halving for quality downscales. |
| Convert | `image.convert` | To PNG / JPEG / WebP. Reads GIF, BMP, AVIF. JPEG background fill for transparency. |
| Compress | `image.compress` | Re-encode at lower quality. **Never returns a larger file**: if the result is bigger, the original is kept and the user is told. |

**Backend today:** OffscreenCanvas + `createImageBitmap` in the worker.

**Fidelity rules:**
- EXIF orientation is applied on decode (`imageOrientation: 'from-image'`), so outputs display upright.
- **JPEG → JPEG keeps EXIF and ICC profile segments.** Canvas encoding drops them, so they are copied over at byte level (`jpegMetadata.ts`). The orientation tag is reset to 1, because the pixels are already rotated. When an ICC profile is kept, decoding uses `colorSpaceConversion: 'none'` so the pixels stay in the profile's colour space.
- Other format pairs: metadata is not carried over yet, and the user is warned.
- Browsers that cannot encode a requested format (Safari, for WebP) silently return PNG. We detect this and fail with a clear message instead of mislabelling the file.

**Roadmap (Phase 2):** a WASM codec backend (jSquash: mozjpeg, oxipng, libwebp, libavif) for better compression, AVIF output and the same output on every browser. It is selected per operation through the same `ImageJob` interface. HEIC input needs a licensing review first, because of patents.

### 7.3 Later modules (cheap, many entry points)

| Module | Operations | Libraries |
|---|---|---|
| Archives | ZIP create / extract / inspect | fflate (already a dependency) |
| Data | CSV ↔ JSON ↔ XML ↔ YAML | papaparse, fast-xml-parser, yaml |
| Files | Batch rename, hash (SHA-256 etc.), metadata inspect | WebCrypto |
| Documents | Markdown editor/preview, text extraction | markdown-it, PDF.js text layer |

### 7.4 Hard modules (separate fidelity suites)

| Module | Approach | Risks |
|---|---|---|
| Media | WebCodecs for encode and decode, plus Mediabunny or mp4box.js for muxing | Codec availability differs by browser. ffmpeg.wasm is large, slow and GPL/LGPL. Patent-encumbered codecs. |
| Office | LibreOffice WASM, desktop build only | Download size, memory, layout fidelity |

## 8. Quality strategy

| Layer | Tooling | What it proves |
|---|---|---|
| Unit | Vitest (Node) | Registry, params, detection, page ranges, resize geometry, JPEG segment surgery, pipeline semantics (type-checking, concurrency, per-file failure, abort), ZIP naming |
| Module fidelity | Vitest + real pdf-lib documents | Page order, rotation, metadata round-trip, in-place structure preservation, warnings |
| End-to-end | Playwright on the **production build** (with CSP + service worker) | Real workers and canvas codecs; 5×4000×3000 batch → WebP ZIP; EXIF kept, orientation applied, tag reset; metadata stripping; offline reload; no external requests; no horizontal scroll at phone width |

**Per-module test corpora (Phase 2):** a versioned set of real-world files, such as PDFs from different producers, damaged files, PDF/A, CMYK JPEGs, 16-bit PNGs and animated GIFs. Each module runs it in CI with expected outputs or invariants.

## 9. Business model

Processing happens locally, so serving a user costs almost nothing.
- **Free:** every single operation, with no watermark and no sign-up.
- **Pro:** large batches, unlimited saved recipes and a recipe library, folder output, priority codecs.
- **Team / Enterprise:** a "privacy-guaranteed" offering, either a self-hostable build or deployment with a pinned CSP, plus shared recipes. This tier is the most likely source of revenue.
- **Desktop (Tauri):** fewer memory limits, native file access, Office conversion.

## 10. Phases

| Phase | Scope | Status |
|---|---|---|
| **1. Core + MVP** | Registry, worker pool, pipeline runner, recipes, PDF (merge, split, rotate, reorder, delete), images (resize, convert, compress), ZIP output, CSP, offline, e2e | **Done in this PR** |
| 2. Reach | Pre-rendered tool pages, IndexedDB/OPFS, File System Access output, WASM image codecs, memory pre-flight, Archives/Data/Files modules, test corpora | Next |
| 3. Depth | PDF thumbnails and visual reorder (PDF.js), annotate and forms, media metadata, first media operations | |
| 4. Desktop | Tauri build, Office conversion | |

## 11. Open questions
1. **Hosting and headers:** which host? It must send the CSP (including `frame-ancestors`) as HTTP headers, plus long-lived cache headers for hashed assets.
2. **Licensing:** MuPDF (AGPL) vs. PDFium for Phase 3. HEIC decoding.
3. **Analytics:** is any measurement acceptable under the privacy promise (e.g. self-hosted, aggregate counters per tool page)?
4. **Brand/domain** for the tool pages.
