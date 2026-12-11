# Translation review checklist

Use this checklist when adding or changing user-facing text in Plumb, Intact,
Unsaid or Unsent. The shared terminology authority is
[i18n-glossary.md](i18n-glossary.md); the family-wide language and message rules
are in [i18n-family.md](i18n-family.md).

## 1. Meaning before wording

- Translate the intended action and user outcome, not the English word order.
- Read the message in its actual UI context: button, heading, hint, status,
  error, tooltip or long-form explanation.
- Prefer short, natural wording over literal translations. Remove unnecessary
  repetition, but do not remove a condition, warning or privacy qualification.
- Keep the tone consistent: Indonesian addresses the reader as **Anda**;
  Japanese uses polite form (です・ます) for sentences and concise dictionary
  forms or nouns for buttons and menu items.

## 2. Family terminology

- Use the glossary for shared concepts. Do not introduce a synonym merely to
  make one sentence sound different.
- Indonesian preferences include **berkas** for a computer file,
  **peramban** for a browser, **unduh** for download and **sunting** for edit.
  Use **dokumen** for a user-facing document, not as a blanket replacement for
  berkas.
- Japanese distinguishes **ファイル** (a computer file), **文書** (the Word
  document itself, especially in Intact's Word-style labels) and
  **ドキュメント** (established feature names or generic editor UI). Choose by
  context; do not mechanically replace one with another.
- Keep action concepts distinct: **入力** is entering content, **編集** is
  changing it, **保存** is saving, **書き出し** is exporting, and
  **ダウンロード** is downloading.
- App names (Plumb, Intact, Unsaid, Unsent) and Instruments remain unchanged.

## 3. Locale-specific writing

- Indonesian: use natural Indonesian syntax; prefer active, direct sentences;
  use consistent capitalisation and the base verb for button labels.
- Japanese: use full-width Japanese punctuation and brackets in Japanese
  prose; do not insert spaces between Japanese text and placeholders. Retain
  spaces where they are part of Latin-script names or technical syntax.
- Use the locale's established spelling and loanword choices consistently.
  Do not translate code, file extensions, keyboard shortcuts, product names or
  machine-readable output.

## 4. Technical integrity

- Preserve every interpolation placeholder exactly, including its spelling,
  case and braces (for example, `{{name}}` and `{{count}}`).
- Preserve HTML tags, Markdown, code, keyboard shortcuts, file extensions,
  URLs and format tokens. Translate only the human-readable text around them.
- Check that punctuation, ellipses and sentence-ending marks convey the same
  intent as the source. An ellipsis (…) should remain when it signals that a
  dialog or further step follows.
- Do not add a full stop to a button or menu label unless the source and UI
  convention require one.

## 5. Before merging

- Compare English, Indonesian and Japanese side by side, in context.
- Check every changed key in all three languages; a source-language edit may
  require both translations to change.
- Run the app's locale tests and build. Check for missing keys, unused keys,
  placeholder mismatches and malformed JSON.
- Review long messages for readability and short labels for recognisability.
- Treat machine checks as a safety net, not proof of linguistic quality. Ask a
  fluent speaker to review ambiguous or high-impact wording.
