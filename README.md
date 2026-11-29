# Universal File Studio

One private studio for everyday file tasks. Merge, split and rotate PDFs. Resize, convert and compress images. Process one file or hundreds, and chain steps into reusable recipes. **Everything runs in your browser. Files are never uploaded.**

- Spec and roadmap: [docs/SPEC.md](docs/SPEC.md)
- License: MPL-2.0

## Features (Phase 1)

| Module | Operations |
|---|---|
| PDF | Merge, split, rotate, reorder/extract, delete pages |
| Images | Resize (fit / cover / stretch), convert (PNG, JPEG, WebP; reads GIF, BMP, AVIF), compress |

- **Universal drop:** files are identified by content, and only the operations that apply are offered.
- **Batch:** runs on a pool of Web Workers. A failure in one file never fails the batch. Results download as a ZIP.
- **Recipes:** linear pipelines, type-checked before they run, with presets that can be saved.
- **Private and offline:** a strict Content-Security-Policy, no third-party requests, and a service worker that precaches everything.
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

## Adding an operation

1. Write an `OperationDef` (see `src/core/types.ts`) in a module's `operations.ts`. Put the heavy implementation behind a dynamic `import()` so it loads only in the worker.
2. Register it in `src/modules/index.ts`.

The tool page, drag-and-drop suggestion, settings form, batch support and recipe type-checking all follow from that definition.

## Layout

```
src/core/          registry, params, detection, pipeline runner, executors, worker pool, ZIP
src/modules/pdf/   page ranges, pdf-lib helpers, operations (+ lazy impl)
src/modules/image/ geometry, JPEG metadata, canvas backend, operations
src/ui/            React UI
e2e/               Playwright tests against the production build
```
