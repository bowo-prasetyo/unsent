// The one locale the interface formats numbers and dates in and sorts its lists by, following the
// interface language (see i18n.ts, and docs/i18n-family.md §3). Every Intl formatter the interface
// uses for what people read comes from here, so the locale is decided in one place.
//
// Not for data: a tool's output meant to be copied or parsed (JSON numbers, CSV, ISO dates) is the
// same in every language, and the code that formats it says so.

const runtimeDefault = (): string => new Intl.DateTimeFormat().resolvedOptions().locale;

let current = runtimeDefault();

/** The locale in use, e.g. "en-GB". */
export const locale = (): string => current;

/** Uses `tag` (a BCP 47 language tag), or the browser's default when empty; returns the locale now in use. */
export function setLocale(tag?: string): string {
  try {
    current = tag ? Intl.getCanonicalLocales(tag)[0]! : runtimeDefault();
  } catch {
    current = runtimeDefault();
  }
  return current;
}

// Building an Intl object is slow next to using one, so they're kept per locale and options.
const cache = new Map<string, unknown>();
function cached<T>(name: string, make: (locale: string) => T, options: object): T {
  const key = `${name}|${current}|${JSON.stringify(options)}`;
  let made = cache.get(key) as T | undefined;
  if (!made) cache.set(key, (made = make(current)));
  return made;
}

/** 1234 -> "1,234" (in English), "1.234" (in Indonesian). */
export const formatNumber = (n: number, options: Intl.NumberFormatOptions = {}): string =>
  cached('NumberFormat', (l) => new Intl.NumberFormat(l, options), options).format(n);

/** A date (a Date or a time) with Intl.DateTimeFormat's options, e.g. { dateStyle: 'medium' }. */
export const formatDate = (date: Date | number, options: Intl.DateTimeFormatOptions = {}): string =>
  cached('DateTimeFormat', (l) => new Intl.DateTimeFormat(l, options), options).format(date);

/** ["a", "b", "c"] -> "a, b, and c" (in English). */
export const formatList = (items: string[], type: Intl.ListFormatType = 'conjunction'): string =>
  cached('ListFormat', (l) => new Intl.ListFormat(l, { type }), { type }).format(items);

/** A collator for the interface's locale, e.g. collator({ numeric: true }). */
export const collator = (options: Intl.CollatorOptions = {}): Intl.Collator =>
  cached('Collator', (l) => new Intl.Collator(l, options), options);
