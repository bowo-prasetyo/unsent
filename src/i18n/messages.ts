// Looking messages up, without React: shared by the interface (i18n.ts) and the tools' code, which
// also runs in a worker (src/core/isolate.worker.ts) where the interface isn't loaded.
import { formatNumber } from './locale';

export type Messages = { [key: string]: string | Messages };
export type Params = Record<string, unknown>;

export const SOURCE = 'en';
export const PSEUDO = 'en-XA';

const lookup = (messages: Messages | undefined, path: string): string | Messages | undefined =>
  path.split('.').reduce<string | Messages | undefined>((node, part) => (node == null || typeof node === 'string' ? undefined : node[part]), messages);
export { lookup };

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

/** The message for `key` in `messages`, the plural form for params.count if there is one. */
export function find(messages: Messages | undefined, lang: string, key: string, params: Params): string | null {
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

/** Fills {{name}} placeholders; numbers are formatted for the locale. */
export function interpolate(msg: string, params: Params): string {
  return msg.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (whole, name: string) => {
    const value = params[name];
    if (value == null) return whole;
    return typeof value === 'number' ? formatNumber(value) : String(value);
  });
}

// --- Messages written in the code ---------------------------------------------------

let lang = SOURCE;
let translated: Messages | undefined;
let pseudoText: ((msg: string) => string) | null = null;

/** The language tm and tmn use, with its catalogue (none for English) and, for the pseudo-language, its maker. */
export function setCodeLanguage(code: string, messages?: Messages, pseudo?: (msg: string) => string): void {
  lang = code;
  translated = code === SOURCE ? undefined : messages;
  pseudoText = code === PSEUDO ? (pseudo ?? null) : null;
}

/** The language tm uses, with its catalogue, to hand to a worker. */
export const codeLanguage = (): { lang: string; messages?: Messages } => ({ lang, messages: translated });

/**
 * A message whose English is written where it is used: the tools' names, help and settings (in
 * their definitions) and what their code says (results, errors), and the pages' titles. `key`
 * names it for translators (scripts/make-messages.mjs collects every key with its English into
 * src/locales/tools/en.json); the translation is used when the language has one, else `english`.
 * English stays in the code, so the page bundle carries no copy of it. Keys used by the tools'
 * code start with "tools.", which is what a worker is given.
 *
 *   tm('tools.text.replace.findEmpty', 'Enter the text to find.')
 */
export function tm(key: string, english: string, params: Params = {}): string {
  if (pseudoText) return interpolate(pseudoText(english), params);
  const msg = translated ? find(translated, lang, key, params) : null;
  return interpolate(msg ?? english, params);
}

/** tm for a count: `one` and `other` are the English forms (key_one, key_other); `count` fills {{count}}. */
export function tmn(key: string, one: string, other: string, count: number, params: Params = {}): string {
  const all = { ...params, count };
  if (pseudoText) return interpolate(pseudoText(count === 1 ? one : other), all);
  const msg = translated ? find(translated, lang, key, all) : null;
  return interpolate(msg ?? (pluralCategory(SOURCE, count) === 'one' ? one : other), all);
}
