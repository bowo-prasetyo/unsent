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

A sealed envelope on an ink-blue tile (`public/favicon.svg`). The letter is ready, but it stays with you. The wax seal is the one warm accent.

- Use the mark with at least 4 px of clear space, at 16 px or larger.
- Don't recolour the seal, add a paper plane or arrow, or show the envelope open or in motion. The mark is about staying put.

## Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| Ink (`--accent`) | `#3b4cca` | `#9aa5ff` | Links, primary buttons, mark tile |
| Seal (`--seal`) | `#c8431f` | `#ff8a65` | One accent per screen at most (e.g. "Nothing sent."), large text only |
| Seal (mark) | `#e4572e` | — | Only inside the mark |

Status colours (ok, warn, danger) stay as they are in `src/ui/styles.css`. Seal is not an error colour, so don't use it for warnings.

## Type

System UI font. The wordmark is weight 750 with −0.02em letter spacing. Headings are tight (−0.02em). Body text is regular.

## In code

- Display name and tagline: `SITE_NAME` and `TAGLINE` in `src/ui/meta.ts`. Use those; don't hard-code the name.
- User-facing file names use `unsent` (`unsent.zip`, `unsent-recipes.json`).
- **Internal identifiers keep the `file-studio` prefix:** the IndexedDB database, the `file-studio-recipes` export format, the service-worker cache, the OPFS folder, worker names and the BroadcastChannel. Renaming them would cut users off from their saved recipes and history.
