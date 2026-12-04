// The family's rules for choosing the interface language (docs/i18n-family.md, §2), the same in
// Plumb, Intact, Unsaid and Unsent. The four live on one origin, so the language chosen in one is
// the language of all four: it is kept under one key in localStorage. Each app keeps a copy of
// this file (src/familyLanguage.js in Plumb and Intact, src/i18n/familyLanguage.ts in Unsaid and
// Unsent): change them together.
//
//   resolveLanguage(savedLanguage() ?? '', ['en', 'id', 'ja'])
//     1. ?lang=ja in the page's address (for that page only, never saved)
//     2. the family's choice, under "family.language" ('' = the browser's)
//     3. the browser's languages
//     4. English

export const SOURCE = 'en';
export const PSEUDO = 'en-XA';
export const LANGUAGE_KEY = 'family.language';

/** Each language's name in that language, for the family's language menus. */
export const LANGUAGE_NAMES: Readonly<Record<string, string>> = { en: 'English', id: 'Bahasa Indonesia', ja: '日本語', [PSEUDO]: 'Pseudo (testing)' };

// Old codes still sent for a language: Indonesian was "in".
const ALIASES: Readonly<Record<string, string>> = { in: 'id' };
const base = (tag: string): string => {
  const b = String(tag).split(/[-_]/)[0]!.toLowerCase();
  return ALIASES[b] ?? b;
};

const store = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage blocked: the browser's language decides
  }
};

/** The family's choice: a language code, '' for the browser's, or null when nobody has chosen yet. */
export function savedLanguage(): string | null {
  try {
    return store()?.getItem(LANGUAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Remembers `choice` (a code, or '' for the browser's) for all the family's apps. */
export function saveLanguage(choice: string): void {
  try {
    store()?.setItem(LANGUAGE_KEY, choice ?? '');
  } catch {
    // For this page only, then.
  }
}

/** An app's own earlier setting becomes the family's choice, once: only if the family has none yet. */
export function adoptLanguage(earlier: unknown): void {
  if (savedLanguage() === null && typeof earlier === 'string' && earlier) saveLanguage(earlier);
}

/** The language the page's address asks for (`?lang=ja`), or ''. */
export function addressLanguage(search: string = globalThis.location?.search ?? ''): string {
  try {
    return new URLSearchParams(search).get('lang')?.trim() ?? '';
  } catch {
    return '';
  }
}

/** The language of `available` that is `want`, or the same language as it ("ja" for "ja-JP"), or null. */
export function matchLanguage(want: string | null | undefined, available: readonly string[]): string | null {
  if (!want) return null;
  const w = String(want).toLowerCase();
  return available.find((l) => l.toLowerCase() === w) ?? available.find((l) => base(l) === base(w)) ?? null;
}

/** The first of the `preferred` languages (e.g. navigator.languages) that `available` has, else English. */
export function bestLanguage(preferred: readonly string[] = [], available: readonly string[] = [SOURCE]): string {
  for (const want of preferred) {
    const found = matchLanguage(want, available);
    if (found) return found;
  }
  return SOURCE;
}

/**
 * The interface language, by the family's rules: the address's (if this app has it), else
 * `choice` (the family's; '' for none: English if this app hasn't that language), else the
 * browser's, else English. The pseudo-language is taken from the address or the choice as it is.
 */
export function resolveLanguage(
  choice: string,
  available: readonly string[],
  { browser = globalThis.navigator?.languages ?? [], search }: { browser?: readonly string[]; search?: string } = {},
): string {
  const asked = addressLanguage(search);
  if (asked === PSEUDO) return PSEUDO;
  const fromAddress = matchLanguage(asked, available);
  if (fromAddress) return fromAddress;
  if (choice === PSEUDO) return PSEUDO;
  if (choice) return matchLanguage(choice, available) ?? SOURCE;
  return bestLanguage(browser, available);
}

/**
 * Calls `listener(choice)` when the family's choice changes in another tab, of any of the four
 * apps. Returns a function that stops listening.
 */
export function onLanguageChanged(listener: (choice: string) => void): () => void {
  if (typeof globalThis.addEventListener !== 'function') return () => {};
  const handler = (e: StorageEvent) => {
    if (e.key === LANGUAGE_KEY || e.key === null) listener(savedLanguage() ?? '');
  };
  globalThis.addEventListener('storage', handler);
  return () => globalThis.removeEventListener('storage', handler);
}
