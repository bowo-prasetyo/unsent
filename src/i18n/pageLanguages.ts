// The languages the pages for search engines are built in (docs/i18n-family.md §7). English, the
// source language, keeps the addresses it has (/unsent/tools/merge-pdf); every other language has
// its own copy of the home page and the tool pages, pre-rendered in it, in a folder named after it
// (/unsent/ja/tools/merge-pdf), with the same English slugs. The folder decides the page's
// language (§2.1).
//
// A language's copies are built as soon as it has a translation, so speakers can review them on
// the site and readers who choose the language in the menu get them; but they are kept from
// search engines (noindex, no hreflang, not in the sitemap) until a speaker has reviewed the
// language and checked the words people search for in it (§7.7, §7.9). Then its code goes into
// INDEXED_LANGUAGES.

/** Languages with a pre-rendered copy of the pages, each in its own folder. Kept the same as src/locales/ (pageLanguages.test.ts). */
export const PAGE_LANGUAGES: readonly string[] = ['id', 'ja'];

/**
 * Of PAGE_LANGUAGES, those a speaker has reviewed: only their copies are put before search engines.
 * Add a code here once its review is done (docs/i18n-family.md §7.9, §8).
 */
export const INDEXED_LANGUAGES: readonly string[] = ['id', 'ja'];

/** The source language, which has no folder. */
const SOURCE = 'en';

/** Every language with a copy of the pages, English first. */
export const allPageLanguages = (): string[] => [SOURCE, ...PAGE_LANGUAGES];

/** The languages put before search engines (hreflang, canonical links, the sitemap), English first. */
export const indexedLanguages = (indexed: readonly string[] = INDEXED_LANGUAGES): string[] => [SOURCE, ...PAGE_LANGUAGES.filter((l) => indexed.includes(l))];

/** Whether a language's copies may be indexed. English always may. */
export const isIndexedLanguage = (lang: string, indexed: readonly string[] = INDEXED_LANGUAGES): boolean => lang === SOURCE || lang === '' || (PAGE_LANGUAGES.includes(lang) && indexed.includes(lang));

/**
 * The language folder a path under `base` is in ("ja" for /unsent/ja/tools/merge-pdf), or ''
 * for English and for paths outside the base.
 */
export function pageLanguage(pathname: string, base: string = import.meta.env?.BASE_URL ?? '/'): string {
  const baseNoSlash = base.replace(/\/+$/, '');
  if (baseNoSlash && pathname !== baseNoSlash && !pathname.startsWith(`${baseNoSlash}/`)) return '';
  const first = pathname.slice(baseNoSlash.length).split('/')[1] ?? '';
  return PAGE_LANGUAGES.includes(first) ? first : '';
}

/** An app path ("/tools/merge-pdf") in a language's folder ("/ja/tools/merge-pdf"); English and other languages keep it as it is. */
export const inLanguage = (appPath: string, lang: string): string => (PAGE_LANGUAGES.includes(lang) ? `/${lang}${appPath === '/' ? '/' : appPath}` : appPath);

/** Open Graph's name for a language (og:locale): language_TERRITORY. */
export const OG_LOCALES: Readonly<Record<string, string>> = { en: 'en_US', id: 'id_ID', ja: 'ja_JP' };
export const ogLocale = (lang: string): string => OG_LOCALES[lang || SOURCE] ?? lang.replace('-', '_');
