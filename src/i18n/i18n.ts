// The words the interface shows, in the reader's language.
//
//   t('nav.library')                        -> "Library"
//   t('library.saved', { count: 3 })        -> "3 saved"
//
// Messages live in src/locales/<language>.json, in the i18next JSON v4 format that translation
// tools (Weblate, Crowdin, Lokalise…) read and write: nested keys, {{name}} placeholders, and
// plural forms as sibling keys with the CLDR category as a suffix (saved_one, saved_other…),
// picked with Intl.PluralRules when the parameters include `count`. Numbers given as parameters
// are formatted for the locale. This is the engine Plumb uses, kept the same across the family
// (docs/i18n-family.md §4).
//
// English is built in; other languages load when chosen, so each reader only downloads their own.
// A message missing from a translation falls back to English. The language is chosen by the
// family's rules (familyLanguage.ts): ?lang= in the address, else the language chosen in any of
// the family's apps, else the browser's.
//
// Pre-rendered pages are in English, so the page hydrates in English and then turns to the
// reader's language (startLanguage, after hydration): React would otherwise find text that
// doesn't match the HTML.
//
// "en-XA" is a pseudo-language for testing: English made longer and accented, in brackets, so
// text that isn't translatable, or gets cut off, stands out.
import { useSyncExternalStore } from 'react';
import en from '../locales/en.json';
import { LANGUAGE_NAMES, PSEUDO, SOURCE, bestLanguage as familyBest, onLanguageChanged, resolveLanguage, saveLanguage, savedLanguage } from './familyLanguage';
import { formatNumber, setLocale } from './locale';

export { PSEUDO, SOURCE };

type Messages = { [key: string]: string | Messages };
type Params = Record<string, unknown>;

const catalogs: Record<string, Messages> = { [SOURCE]: en as Messages };
const loaders: Record<string, () => Promise<Messages | { default: Messages }>> = {};
let current = SOURCE;
let choice = savedLanguage() ?? '';
const listeners = new Set<() => void>();
let version = 0; // counts changes of the language or the choice, for components to render again
const changed = () => {
  version++;
  listeners.forEach((l) => l());
};
const snapshot = () => version;

/** The language the interface is in, e.g. "en". */
export const language = (): string => current;

/** The family's choice: a language, or '' for the browser's. */
export const languageChoice = (): string => choice;

/** Tells the app which translations exist: { id: () => import(...) }. */
export function registerCatalogs(map: Record<string, () => Promise<Messages | { default: Messages }>>): void {
  Object.assign(loaders, map);
}

/** The languages that can be chosen, the source language first. */
export const languages = (): string[] => [SOURCE, ...Object.keys(loaders).filter((l) => l !== SOURCE).sort()];

/** The languages offered in a language menu: the pseudo-language too in development, or once chosen. */
export const languageChoices = (): string[] => (import.meta.env?.DEV || choice === PSEUDO ? [...languages(), PSEUDO] : languages());

/** The best language there is for these preferences (e.g. navigator.languages), else English. */
export const bestLanguage = (preferred: readonly string[] = [], available: readonly string[] = languages()): string => familyBest(preferred, available);

/** A language's name in that language, as the family's menus name it. */
export function languageName(lang: string): string {
  if (LANGUAGE_NAMES[lang]) return LANGUAGE_NAMES[lang]!;
  try {
    const name = new Intl.DisplayNames([lang], { type: 'language' }).of(lang);
    return name ? name[0]!.toLocaleUpperCase(lang) + name.slice(1) : lang;
  } catch {
    return lang;
  }
}

// --- Looking messages up ------------------------------------------------------------

const lookup = (messages: Messages | undefined, path: string): string | Messages | undefined =>
  path.split('.').reduce<string | Messages | undefined>((node, part) => (node == null || typeof node === 'string' ? undefined : node[part]), messages);

const pluralRules = new Map<string, Intl.PluralRules>();
function pluralCategory(lang: string, count: number): string {
  let rules = pluralRules.get(lang);
  if (!rules) {
    try {
      rules = new Intl.PluralRules(lang === PSEUDO ? SOURCE : lang);
    } catch {
      rules = new Intl.PluralRules(SOURCE);
    }
    pluralRules.set(lang, rules);
  }
  return rules.select(count);
}

function find(messages: Messages | undefined, lang: string, key: string, params: Params): string | null {
  if (typeof params.count === 'number') {
    const forms = [params.count === 0 && `${key}_zero`, `${key}_${pluralCategory(lang, params.count)}`, `${key}_other`];
    for (const k of forms) {
      const msg = k ? lookup(messages, k) : undefined;
      if (typeof msg === 'string') return msg;
    }
  }
  const msg = lookup(messages, key);
  return typeof msg === 'string' ? msg : null;
}

function interpolate(msg: string, params: Params): string {
  return msg.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (whole, name: string) => {
    const value = params[name];
    if (value == null) return whole;
    return typeof value === 'number' ? formatNumber(value) : String(value);
  });
}

const missing = new Set<string>();

/** The message for `key` in the current language (or `lang`), with `params` filled in. */
export function t(key: string, params: Params = {}, lang: string = current): string {
  const msg = find(catalogs[lang] ?? catalogs[SOURCE], lang, key, params) ?? find(catalogs[SOURCE], SOURCE, key, params);
  if (msg == null) {
    if (!missing.has(key)) {
      missing.add(key);
      console.warn(`Missing message: ${key}`);
    }
    return key;
  }
  return interpolate(msg, params);
}

/** Whether a message exists (in English, which has them all). */
export const hasMessage = (key: string): boolean => typeof lookup(catalogs[SOURCE], key) === 'string' || typeof lookup(catalogs[SOURCE], `${key}_other`) === 'string';

/**
 * t, for a component: it renders again when the language changes. Every component that shows
 * messages gets its t this way.
 */
export function useT(): typeof t {
  useSyncExternalStore(subscribe, snapshot, () => 0);
  return t;
}

/** The interface language, for a component (renders again when it changes). */
export function useLanguage(): string {
  useSyncExternalStore(subscribe, snapshot, () => 0);
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// --- Rich text ----------------------------------------------------------------------

/**
 * A message with a little markup, as [{ text, tag }] runs: <strong>, <em>, <kbd> and <code> only,
 * never nested. Parameters are filled in after the markup is found, so a parameter's text is never
 * read as markup. (Rendered by the T component, as text, never as HTML.)
 */
export type Run = { text: string; tag: 'strong' | 'em' | 'kbd' | 'code' | null };
const TAGS = /<(strong|em|kbd|code)>(.*?)<\/\1>/gs;
export function richText(key: string, params: Params = {}): Run[] {
  const raw = find(catalogs[current] ?? catalogs[SOURCE], current, key, params) ?? find(catalogs[SOURCE], SOURCE, key, params) ?? key;
  const runs: Run[] = [];
  let at = 0;
  for (const m of raw.matchAll(TAGS)) {
    if (m.index > at) runs.push({ text: interpolate(raw.slice(at, m.index), params), tag: null });
    runs.push({ text: interpolate(m[2]!, params), tag: m[1] as Run['tag'] });
    at = m.index + m[0].length;
  }
  if (at < raw.length) runs.push({ text: interpolate(raw.slice(at), params), tag: null });
  return runs;
}

// --- Choosing the language ----------------------------------------------------------

const base = (tag: string) => tag.split('-')[0]!.toLowerCase();

async function load(lang: string): Promise<Messages> {
  if (catalogs[lang]) return catalogs[lang]!;
  // The pseudo-language is for testing: its code loads only when it is asked for.
  if (lang === PSEUDO) return (catalogs[lang] = (await import('./pseudo')).pseudoCatalog(catalogs[SOURCE]!));
  try {
    const messages = await loaders[lang]?.();
    if (messages) catalogs[lang] = ('default' in messages ? messages.default : messages) as Messages;
  } catch (e) {
    console.error(`Couldn't load the ${lang} translation`, e); // English it is
  }
  return catalogs[lang] ?? catalogs[SOURCE]!;
}

/**
 * Uses `choice` ('' means the browser's languages) for the interface, unless the page's address
 * asks for another (?lang=ja), and the matching locale for numbers and dates: the browser's own
 * when it's the same language (so British English keeps British dates), else the language's.
 */
export async function applyLanguage(choiceNow = '', browser: readonly string[] = globalThis.navigator?.languages ?? [], search?: string): Promise<string> {
  let lang = resolveLanguage(choiceNow, languages(), { browser, search });
  if ((await load(lang)) === catalogs[SOURCE] && lang !== SOURCE && lang !== PSEUDO) lang = SOURCE;
  const runtime = new Intl.DateTimeFormat().resolvedOptions().locale;
  const formatLang = lang === PSEUDO ? SOURCE : lang;
  setLocale(base(runtime) === base(formatLang) ? runtime : formatLang);
  if (globalThis.document) document.documentElement.lang = lang;
  if (lang !== current) {
    current = lang;
    changed();
  }
  return lang;
}

/** Chooses the interface language for the family ('' for the browser's), and uses it. */
export function chooseLanguage(code: string): Promise<string> {
  saveLanguage(code);
  choice = code;
  changed();
  return applyLanguage(code);
}

/**
 * Turns the interface to the reader's language, by the family's rules; call it once the page is
 * hydrated. A choice made in another tab, of any of the family's apps, applies at once.
 */
let started: Promise<string> | null = null;
export function startLanguage(): Promise<string> {
  if (started) return started;
  onLanguageChanged((code) => {
    choice = code;
    changed();
    void applyLanguage(code);
  });
  return (started = applyLanguage(choice));
}
