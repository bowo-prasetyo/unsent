# The family's languages

Plumb, Intact, Unsaid and Unsent are one family: four apps on one origin,
`https://bowo-prasetyo.github.io`. A person who reads them in Japanese should get
all four in Japanese, with the same words for the same things, and choose that
once. These are the rules the four follow to get there. **This file is the same
in all four repositories: change it in all four together**, as with the file
handoff protocol.

The glossary of shared words is [i18n-glossary.md](i18n-glossary.md).

## 1. Languages

| Code | Language | Name in its menu |
|---|---|---|
| `en` | English: the source language, built into every app | English |
| `id` | Indonesian | Bahasa Indonesia |
| `ja` | Japanese | 日本語 |
| `en-XA` | Pseudo-language, for testing only (see §6) | Pseudo (testing) |

Codes are bare language subtags, never regions (`ja`, not `ja-JP`). The old
Indonesian code `in` is read as `id`. A language is offered in an app's menu only
once that app has a translation for it; the pseudo-language only in development
builds, or once chosen.

## 2. Choosing the language

Every app picks the interface language the same way, taking the first of these
that gives one:

1. **The page's address**: its language folder (`/unsent/ja/tools/merge-pdf`,
   §7), or `?lang=ja`. For that page only, never saved. It is for pages and
   links meant to open in one language (a page found through a search engine, a
   support answer, a test). A code the app doesn't have is ignored.
2. **The family's choice**, kept in `localStorage` under **`family.language`**.
   Its value is a code, or `""` for "the same as the browser"; no value at all
   means nobody has chosen yet. Every app's language menu reads and writes this
   one key, and as the four share an origin, choosing Japanese in one app
   chooses it in all four, in open tabs too (they listen for the `storage`
   event). If the app has no translation for the language chosen, it shows
   English, and leaves the choice as it is: it never writes the key unless the
   person chooses in its menu.
3. **The browser's languages** (`navigator.languages`), in order: for each, the
   same code, else the same language (`ja-JP` → `ja`, `in` → `id`).
4. **English.**

The apps' own earlier settings (Plumb's `editor.prefs.v1` → `language`,
Intact's `intact.lang`) are copied to `family.language` once, the first time
an app opens and finds the family key empty.

The code that does this is `src/familyLanguage.js` in Plumb and Intact, and
`src/i18n/familyLanguage.ts` in Unsaid and Unsent. Each app keeps a copy: the four copies follow the same rules and are
tested the same way, so change them together.

## 3. What follows the language

- `<html lang>` is the interface language, so screen readers pronounce it
  right and the browser offers the right tools. A document's own content keeps
  its own language (Intact's pages say theirs).
- **Numbers, dates, sizes and sorting** use one locale per app, set from the
  interface language: the browser's own locale when it is the same language
  (British English keeps British dates; `ja-JP` stays `ja-JP`), else the
  interface language's. Every `Intl` formatter, collator and segmenter comes
  from the app's `src/locale.js` (`src/i18n/locale.ts`); nothing calls `toLocaleString()`
  bare, or with a hard-coded locale, for text shown to people.
- **Not localised:** what is data rather than interface. Files written, CSV and
  JSON numbers, ISO dates, a tool's output that is meant to be copied or parsed,
  and a document's own text, styles and fields, are the same in every language.
  Code that formats such data for a machine says so in a comment.

## 4. Messages

- **Format:** the i18next JSON v4 format, which Weblate, Crowdin, Lokalise and
  most translation tools read and write: one file per language, at
  `src/locales/<code>.json`.
- **Placeholders** are `{{name}}`. Numbers given as parameters are formatted
  for the locale.
- **Plurals** are sibling keys with the CLDR category as a suffix: `files_one`,
  `files_other`, picked by `Intl.PluralRules` when the parameters include
  `count`. Indonesian and Japanese use only `_other`; English needs `_one` and
  `_other`. A `_zero` form may be added where "no files" reads better than
  "0 files". Intact, with its natural keys, writes a plural as two
  messages chosen in code (`tn(n, '1 page', '{{n}} pages')`), which is
  enough for English, Indonesian and Japanese; it moves to suffixed keys
  before a language with more forms is added.
- **Markup** is limited to `<strong>`, `<em>`, `<kbd>` and `<code>`, never
  nested, and rendered as elements, never as HTML.
- **Keys:** Plumb, Unsaid and Unsent use nested keys that say what a message is
  for (`home.openFolder`). Intact's key is the English text itself (natural
  keys, a flat file), because it had 750 strings that way before these rules;
  its English file is generated from the code (`npm run i18n:extract`).
- **English is built in.** Other languages are loaded when chosen, so each
  person downloads only their own (the service worker keeps it for offline
  use). A message a translation lacks is shown in English, so a translation can
  be finished bit by bit.
- **Whole sentences.** Never build a sentence from translated pieces
  (`t('Saved to') + name`): word order differs (Japanese puts the verb last).
  Give translators the whole sentence, with placeholders.
- **Store what a thing is, not its words** (a sort order, a version's kind), and
  look up the words when they are shown, so they follow a change of language.

## 5. Shared words

The same thing has the same name in all four apps: a draft is *draf* / *下書き*
everywhere, and "Untitled" is *Tanpa judul* / *無題*. The terms are in
[i18n-glossary.md](i18n-glossary.md); a translator checks it before
naming something, and adds a term used by more than one app. Where an app
deliberately uses another word (Intact follows Microsoft Word's Indonesian and
Japanese names, so people find what they know from Word), the glossary says so.
Where that would make two apps name the same action differently, the family's
word wins: Undo is *Urungkan* and Find is *Cari* everywhere, though Word says
*Batalkan* and *Temukan*.

## 6. Checks every app has

1. **The catalogue test** (a unit test): every message the code asks for is in
   the English catalogue; every message in it is used; every translation's keys
   are English keys with the same placeholders, and the plural forms its
   language uses; markup is only the tags above.
2. **The pseudo-language test** (end-to-end): with `?lang=en-XA` every message
   shows accented, a third longer and in ⟦brackets⟧, so visible text outside
   brackets was never made translatable. The test opens the app's screens in
   it and fails on English outside brackets. An app lists the screens it
   checks; the list grows until it is every screen.
3. **The family rules test:** the address, the family key, the browser's
   languages and English are taken in that order; choosing in the menu writes
   `family.language`; an older setting is adopted once; another tab's choice
   applies.

## 7. Pages for search engines

Unsaid's and Unsent's tool pages are found through search engines, so each
language has its own copy of them, built in that language. A page that turns
to the reader's language only once its script runs is indexed in English,
because search engines judge the HTML they are sent; and GitHub Pages can't
choose a language on the server.

1. **Addresses: a language folder after the app's own.** English keeps the
   addresses it has; the others add their code:
   `/unsent/tools/merge-pdf`, `/unsent/id/tools/merge-pdf`,
   `/unsent/ja/tools/merge-pdf`; `/unsaid/json-formatter`,
   `/unsaid/ja/json-formatter`. No page's own name may be a language code.
2. **Slugs stay English in every language** (`/ja/tools/merge-pdf`, not a
   Japanese name). Japanese names turn into `%E7%B5%90…` when shared, and the
   apps' lists of each other's pages (`sister-links.json`,
   `family-pages.json`) and their checks stay one list. The page's title,
   heading and text carry the words people search for.
3. **Each copy is pre-rendered in its language**: `<html lang>`, the title,
   the description, the text, the FAQ's structured data and `og:locale` are in
   it before any script runs.
4. **Every copy names all of them.** In its `<head>`, a
   `<link rel="alternate" hreflang="…">` for each language and `x-default`
   for English, and a canonical link to itself; the sitemap lists the same
   alternates, and `og:locale:alternate` the other languages.
5. **The folder decides, as rule 2.1 says**: a reader who arrives at a
   Japanese page from a search sees Japanese, whatever the family's choice.
   Nobody is redirected by the browser's languages: search engines' crawlers
   mostly read in English and would never see the other copies. Choosing a
   language in the menu on such a page goes to that language's copy, and saves
   the choice for the family as always.
6. **Only pages meant for search engines get copies**: the tool pages and the
   home pages. The library, the page-not-found page and others that are not
   indexed (`noindex`) have one address in every language, as now. Plumb and
   Intact are editors, not pages people search for: at most their home page.
7. **Search words:** the `keywords` meta tag is not written (search engines
   ignore it). Before a language's copies go live, a speaker of it checks the
   words people search for in it (Japanese: 「PDF 結合」 or 「PDF 合体」?
   Indonesian: *gabung PDF* or *gabungkan PDF*?), and the titles use the
   common one; the same words can be added to the app's own tool search.
8. **Offline:** the service worker keeps the app, not every language's copy
   of every page; a page opened offline turns to its language from the cached
   app.
9. **A language's copies go live only once a speaker has reviewed it** (§8):
   a page put before search engines is the first thing a new reader sees.
   Unsent goes first, as it has the most such pages; Unsaid then uses the
   same code.

## 8. Not decided yet

- Who reviews each language before it ships, and the open terms in the
  glossary.
- Whether to translate slugs after all, once search data shows whether
  English ones cost readers (§7.2).
- Right-to-left languages: the layouts would need mirroring first.
