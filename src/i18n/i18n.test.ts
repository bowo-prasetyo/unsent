// The words the interface shows, in the reader's language (src/i18n/i18n.ts, the engine Plumb
// uses), and the catalog check every family app has (docs/i18n-family.md §6): the English
// catalog (src/locales/en.json) has every message the code asks for and none it doesn't, and every
// translation has English's keys, placeholders and the plural forms its language uses.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import en from '../locales/en.json';
import { PSEUDO, applyLanguage, bestLanguage, hasMessage, language, registerCatalogs, richText, t } from './i18n';
import { pseudo } from './pseudo';
import { locale } from './locale';
import { TAGLINE } from '../brand/brand';

// A made-up translation, with Russian's plural forms (one, few, many).
const ru = {
  nav: { library: 'Библиотека' },
  test: { items_one: '{{count}} элемент', items_few: '{{count}} элемента', items_many: '{{count}} элементов', items_other: '{{count}} элемента' },
};
registerCatalogs({ ru: async () => ru, broken: async () => Promise.reject(new Error('offline')) });

describe('the engine', () => {
  test('messages, with parameters filled in', () => {
    expect(t('nav.library')).toBe('Library');
    expect(t('footer.languageAuto', { language: 'English' })).toBe('Same as the browser (English)');
    expect(t('footer.languageAuto')).toBe('Same as the browser ({{language}})');
    expect(t('no.such.key')).toBe('no.such.key');
  });

  test('plural forms follow the language’s rules, and missing messages fall back to English', async () => {
    try {
      expect(await applyLanguage('ru', [], '')).toBe('ru');
      expect(language()).toBe('ru');
      expect(t('test.items', { count: 1 })).toBe('1 элемент');
      expect(t('test.items', { count: 3 })).toBe('3 элемента');
      expect(t('test.items', { count: 5 })).toBe('5 элементов');
      expect(t('nav.library')).toBe('Библиотека');
      expect(t('nav.label')).toBe('Main');
      expect(t('nav.library', {}, 'en')).toBe('Library');
      expect(locale()).toBe('ru');
    } finally {
      await applyLanguage('en', [], '');
    }
  });

  test('numbers given as parameters are formatted for the locale', async () => {
    try {
      await applyLanguage('ru', [], '');
      expect(t('test.items', { count: 1234 })).toBe('1 234 элемента');
    } finally {
      await applyLanguage('en', [], '');
    }
  });

  test('the address, then the choice, then the browser; a translation that fails to load leaves English', async () => {
    try {
      expect(await applyLanguage('', ['ru-RU', 'en-US'], '')).toBe('ru');
      expect(await applyLanguage('ru', [], '?lang=en')).toBe('en');
      expect(await applyLanguage('broken', [], '')).toBe('en');
      expect(await applyLanguage('', [], '?lang=en-XA')).toBe(PSEUDO);
      expect(t('nav.library')).toMatch(/^⟦Ĺíƀŕàŕý·+⟧$/);
      expect(bestLanguage(['ru-RU'])).toBe('ru');
    } finally {
      await applyLanguage('en', [], '');
    }
  });

  test('rich text: markup becomes runs, and parameters are never read as markup', () => {
    expect(richText('notFound.didYouMean', { page: '<strong>x</strong>' })).toEqual([{ text: 'Did you mean <strong>x</strong>?', tag: null }]);
  });

  test('the pseudo-language: accented, a third longer, bracketed, with placeholders and markup kept', () => {
    expect(pseudo('Save {{name}} <kbd>now</kbd>')).toBe('⟦Šàṽé {{name}} <kbd>ñóŵ</kbd>···⟧');
  });
});

// --- The catalog -------------------------------------------------------------------

type Messages = { [key: string]: string | Messages };
const ROOT = new URL('../', import.meta.url).pathname;
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
const source = files(ROOT)
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');
const flatten = (node: Messages, path = ''): [string, string][] =>
  Object.entries(node).flatMap(([k, v]) => {
    const key = path ? `${path}.${k}` : k;
    return typeof v === 'string' ? [[key, v] as [string, string]] : flatten(v, key);
  });
const messages = flatten(en as Messages);
const PLURAL = /_(zero|one|two|few|many|other)$/;
const baseKey = (key: string) => key.replace(PLURAL, '');
const placeholders = (msg: string) => [...msg.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]).sort();
const translations = Object.fromEntries(
  readdirSync(join(ROOT, 'locales'))
    .filter((f) => f.endsWith('.json') && f !== 'en.json')
    .map((f) => [f.replace('.json', ''), JSON.parse(readFileSync(join(ROOT, 'locales', f), 'utf8')) as Messages]),
);

describe('the catalog', () => {
  test('the tagline in the header is the brand’s, in English', () => {
    expect(en.app.tagline).toBe(TAGLINE);
  });

  test('every message the code asks for is in the catalog', () => {
    const namespaces = Object.keys(en).join('|');
    const used = new Set(source.match(new RegExp(`(?<=['"\`])(?:${namespaces})\\.[\\w.]+(?=['"\`])`, 'g')));
    expect([...used].filter((key) => !hasMessage(key))).toEqual([]);
  });

  test('every message in the catalog is used', () => {
    const unused = [...new Set(messages.map(([key]) => baseKey(key)))].filter((key) => !["'", '"', '`'].some((q) => source.includes(q + key + q)));
    expect(unused).toEqual([]);
  });

  test('plural messages have an "other" form, and every form takes the same parameters', () => {
    const forms = new Map<string, string[]>();
    for (const [key, msg] of messages) if (PLURAL.test(key)) forms.set(baseKey(key), [...(forms.get(baseKey(key)) ?? []), msg]);
    for (const [key, msgs] of forms) {
      expect(hasMessage(key) && messages.some(([k]) => k === `${key}_other`), key).toBe(true);
      for (const msg of msgs) expect(placeholders(msg), key).toEqual(placeholders(msgs[0]!));
    }
  });

  test('markup in messages is only what the T component renders, never nested', () => {
    for (const [key, msg] of messages) {
      const tags = [...msg.matchAll(/<\/?(\w+)>/g)].map((m) => m[1]);
      expect(tags.every((tag) => ['strong', 'em', 'kbd', 'code'].includes(tag!)), key).toBe(true);
      expect(/<(\w+)>[^<]*<\w+>/.test(msg), key).toBe(false);
    }
  });

  test('translations use the catalog’s keys and the same placeholders as English, in the plural forms their language uses', () => {
    const english = new Map(messages.map(([k, v]) => [baseKey(k), v]));
    for (const [lang, catalog] of Object.entries(translations)) {
      const categories = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
      for (const [key, msg] of flatten(catalog)) {
        expect(english.has(baseKey(key)), `${lang}: ${key}`).toBe(true);
        expect(placeholders(msg), `${lang}: ${key}`).toEqual(placeholders(english.get(baseKey(key))!));
        const form = PLURAL.exec(key)?.[1];
        if (form && form !== 'zero') expect(categories.includes(form as Intl.LDMLPluralRule), `${lang}: ${key}`).toBe(true);
      }
    }
  });
});
