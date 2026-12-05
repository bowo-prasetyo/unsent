# Unsent — Brand guide

## The name

**Unsent** says the product's main promise in one word: your files are never sent anywhere. Every operation runs on the user's device, and that can be checked (SPEC §6).

- **Tagline:** *File tools that never upload.*
- **Hero line:** *Every file task. Nothing sent.*
- Write it as **Unsent**: one word, capital U. Not "UnSent", "Un-sent" or "UNSENT".
- On tool pages, the brand comes last: `Merge PDF — free, private, no upload | Unsent`.

## Personality

A quiet, trustworthy workshop: capable, local and honest. It is never flashy and never alarmist.

- **Plain and exact.** Say what happens ("Your files are never uploaded"), not slogans ("military-grade privacy").
- **Honest about limits.** When something can't be preserved or done, say so. Fidelity is part of the brand.
- **Calm about privacy.** Privacy is the default, not a scare tactic. Don't run other sites down.

## The mark

A sealed envelope on an ink tile. The letter is ready, but it stays with you. The wax seal is the one warm accent.

| File | Use |
|---|---|
| `docs/brand/logo.svg` | The lockup (mark + wordmark) on light backgrounds |
| `docs/brand/logo-dark.svg` | The lockup on dark backgrounds |
| `docs/brand/mark.svg` | The mark alone, 48 px and up |
| `public/favicon.svg`, `favicon.ico` | Favicons: a bolder version for 16–32 px (thicker flap, larger seal, no ring) |
| `public/icon-192.png`, `icon-512.png` | App icons (web app manifest) |
| `public/icon-maskable-512.png`, `apple-touch-icon.png` | Full-bleed versions for Android adaptive icons and iOS, which crop the corners themselves |
| `public/og-image.png` | The website's social preview (1200 × 630), for links to the site |
| `docs/brand/github-social-preview.png` | The repository's social preview on GitHub (1280 × 640), for links to the source code |

Rules:
- Leave clear space around the mark of at least a quarter of its height. Don't use it smaller than 16 px.
- Don't recolour the tile or the seal, add a paper plane or arrow, or show the envelope open or in motion. The mark is about staying put.
- Use the small version below 48 px and the standard one above.

## Social previews

Two images, for two audiences. Both are drawn by `scripts/make-brand-assets.ts` from the brand source.

- **The website** (`public/og-image.png`, 1200 × 630): the lockup and the hero line, for people who will use the tools. Pages point to it in their Open Graph and X tags.
- **The repository** (`docs/brand/github-social-preview.png`, 1280 × 640, GitHub's recommended size): what the project is, for people looking at the source. The wordmark and the hero line on the left; on the right, the mark with a fan of file cards (PDF, HEIC, XLSX, ZIP) tucked behind it; along the bottom, the repository address, "Open source · MPL-2.0" and the "100% on-device" badge. The files are held, not flying anywhere: nothing opens or moves.

Both are often shown at half size, so their text is never smaller than 24 px, and nothing important comes within 80 px of an edge (some apps crop to 1.91:1).

**To set the repository's preview:** on GitHub, open the repository's **Settings → General → Social preview → Edit → Upload an image…** and choose `docs/brand/github-social-preview.png`. GitHub has no API for it, so after the image changes, upload it again.

## The wordmark

**unsent**, lowercase, outlined from Inter Display SemiBold with slightly tightened spacing, so the logo looks the same everywhere without loading a font. Lowercase keeps it quiet and friendly. In running text the name is still written **Unsent**.

In the lockup, the wordmark's x-height is centred on the seal, and the gap between mark and wordmark is a quarter of the mark's height.

## Colour: "ink on paper"

The light theme is warm paper with ink. The dark theme is night with paper-white text. Every text colour below meets WCAG AA (4.5:1) on the backgrounds it's used on, and form-control borders meet 3:1.

| Token | Light | Dark | Use |
|---|---|---|---|
| Background (`--bg`) | `#f7f5f0` paper | `#0f111a` night | Page |
| Surface (`--surface`) | `#ffffff` | `#171a26` | Panels, inputs |
| Text (`--text`) | `#1b1d26` | `#ecebe6` | Body text |
| Muted (`--muted`) | `#5c6070` | `#a2a6b8` | Secondary text |
| Ink (`--accent`) | `#3542b5` | `#a6aeff` | Links, primary buttons, focus rings |
| Seal (`--seal`) | `#b93c19` | `#ff9270` | One accent per screen at most (e.g. "Nothing sent."), large text only |
| Control border (`--border-strong`) | `#8f8a80` | `#5f6582` | Inputs and selects |
| OK (`--ok`) | `#1e7a4b` | `#6fd39b` | "On-device" badge, success |

Fixed artwork colours (the mark's tile `#3542b5`, envelope `#fffdf8`, flap `#c5caf0`, seal `#e0522b`) are in `src/brand/brand.ts`. Warning and danger colours are in `src/ui/styles.css`. Seal is never an error colour.

## Type

The UI uses the system font. Headings are bold with tight letter spacing (−0.03em for the hero). Body text is regular.

## Changing the brand

`src/brand/brand.ts` is the single source: name, tagline, colours, mark and wordmark. After changing it, run:

```bash
node scripts/make-brand-assets.ts
```

That redraws every file in the table above (it needs Node 22.18+ and the Playwright Chromium). A unit test fails if the committed SVGs no longer match the source. `scripts/outline-wordmark.py` regenerates the wordmark outline from Inter Display.

## In code

- Name and tagline: `BRAND_NAME` and `TAGLINE` in `src/brand/brand.ts` (re-exported as `SITE_NAME` and `TAGLINE` by `src/ui/meta.ts`). Use those; don't hard-code the name.
- The header logo is `src/ui/Logo.tsx`, drawn inline so the wordmark follows the theme's text colour.
- User-facing file names use `unsent` (`unsent.zip`, `unsent-recipes.json`).
- **Internal identifiers keep the `file-studio` prefix:** the IndexedDB database, the `file-studio-recipes` export format, the service-worker cache, the OPFS folder, worker names and the BroadcastChannel. Renaming them would cut users off from their saved recipes and history.
