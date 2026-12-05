// The words the interface shows, in the reader's language (src/i18n/i18n.ts, the engine Plumb
// uses), and the catalog check every family app has (docs/i18n-family.md §6): the English
// catalog (src/locales/en.json) has every message the code asks for and none it doesn't, and every
// translation has English's keys, placeholders and the plural forms its language uses.
//
// The operations' and pages' words, whose English is in the code (tm, opText.ts), are listed with it
// in src/locales/tools/en.json by scripts/make-messages.mjs: that file must be up to date, and each
// translation is checked against it the same way. Every message is translated before it merges.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import en from '../locales/en.json';
import { PSEUDO, applyLanguage, bestLanguage, hasMessage, language, registerCatalogs, richText, t } from './i18n';
import { pseudo } from './pseudo';
import { locale } from './locale';
import { TAGLINE } from '../brand/brand';
import toolsEn from '../locales/tools/en.json';
import { setCodeLanguage, tm, tmn } from './messages';
import { opMessages } from './opMessages';
import { optionKey } from './opText';
import { createRegistry, MODULES } from '../modules';
import { LANDINGS } from '../landing/landings';
import { PRESET_RECIPES } from '../ui/recipes';
import { UNSAID_FOR_KIND } from '../family/targets';
import sisterLinks from '../landing/sister-links.json';
import thirdParty from '../legal/thirdParty.json';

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

  test('messages written in the code: English, a translation when the language has one, the pseudo-language', () => {
    try {
      expect(tm('x.found', 'Found {{n}}', { n: 2 })).toBe('Found 2');
      expect(tmn('x.items', '{{count}} item', '{{count}} items', 1)).toBe('1 item');
      expect(tmn('x.items', '{{count}} item', '{{count}} items', 3)).toBe('3 items');
      setCodeLanguage('ru', { x: { found: 'Найдено {{n}}', items_one: '{{count}} элемент', items_many: '{{count}} элементов' } });
      expect(tm('x.found', 'Found {{n}}', { n: 2 })).toBe('Найдено 2');
      expect(tmn('x.items', '{{count}} item', '{{count}} items', 5)).toBe('5 элементов');
      expect(tm('x.other', 'Not translated')).toBe('Not translated');
      setCodeLanguage(PSEUDO, undefined, pseudo);
      expect(tm('x.found', 'Found {{n}}', { n: 2 })).toBe('⟦Ƒóúñđ 2··⟧');
    } finally {
      setCodeLanguage('en');
    }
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
const read = (dir: string) =>
  Object.fromEntries(
    readdirSync(join(ROOT, dir))
      .filter((f) => f.endsWith('.json') && f !== 'en.json')
      .map((f) => [f.replace('.json', ''), JSON.parse(readFileSync(join(ROOT, dir, f), 'utf8')) as Messages]),
  );
const translations = read('locales');
const toolTranslations = read('locales/tools');
const toolEnglish = flatten(toolsEn as Messages);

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
    const check = (lang: string, catalog: Messages, english: Map<string, string>) => {
      const categories = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
      for (const [key, msg] of flatten(catalog)) {
        expect(english.has(baseKey(key)), `${lang}: ${key}`).toBe(true);
        expect(placeholders(msg), `${lang}: ${key}`).toEqual(placeholders(english.get(baseKey(key))!));
        const form = PLURAL.exec(key)?.[1];
        if (form && form !== 'zero') expect(categories.includes(form as Intl.LDMLPluralRule), `${lang}: ${key}`).toBe(true);
      }
    };
    for (const [lang, catalog] of Object.entries(translations)) check(lang, catalog, english);
    const tools = new Map(toolEnglish.map(([k, v]) => [baseKey(k), v]));
    for (const [lang, catalog] of Object.entries(toolTranslations)) check(lang, catalog, tools);
  });

  test('every message is translated, in every plural form its language uses', () => {
    expect(Object.keys(toolTranslations).sort()).toEqual(Object.keys(translations).sort());
    for (const [lang, catalog] of Object.entries(translations)) {
      const categories = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
      for (const [english, translated] of [
        [messages, flatten(catalog)],
        [toolEnglish, flatten(toolTranslations[lang] ?? {})],
      ] as const) {
        const have = new Set(translated.map(([k]) => k));
        const wanted = new Set(english.map(([k]) => (PLURAL.test(k) ? null : k)).filter((k): k is string => k !== null));
        for (const key of new Set(english.filter(([k]) => PLURAL.test(k)).map(([k]) => baseKey(k)))) for (const c of categories) wanted.add(`${key}_${c}`);
        expect([...wanted].filter((k) => !have.has(k)), lang).toEqual([]);
      }
    }
  });
});

describe('the operations’ and pages’ messages', () => {
  test('src/locales/tools/en.json is up to date (run: npm run messages)', () => {
    const sources = Object.fromEntries(files(ROOT).map((f) => [f, readFileSync(f, 'utf8')]));
    const data = [
      ...PRESET_RECIPES.map((r) => [`recipes.${r.id.replace(/^preset\./, '')}.name`, r.name, ''] as const),
      ...Object.entries(UNSAID_FOR_KIND).flatMap(([kind, link]) => [[`unsaidLinks.${kind}.title`, link.title, ''] as const, [`unsaidLinks.${kind}.does`, link.does, ''] as const]),
      ...Object.entries(sisterLinks.links as Record<string, { title: string; does?: string }>).flatMap(([slug, link]) => [
        [`sisterLinks.${slug}.title`, link.title, ''] as const,
        ...(link.does ? [[`sisterLinks.${slug}.does`, link.does, ''] as const] : []),
      ]),
      ...thirdParty.map((c) => [`licenceList.${optionKey(c.name)}.usedFor`, c.usedFor, ''] as const),
    ];
    // Keys only: where each was found differs (file paths are relative in the script).
    expect(opMessages(createRegistry().list(), MODULES, LANDINGS, sources, data as [string, string, string][])).toEqual(toolsEn);
  });

  test('the two catalogues use different top-level names, so a translation can put them side by side', () => {
    expect(Object.keys(toolsEn).filter((k) => k in en)).toEqual([]);
  });

  test('plural messages have an "other" form; markup is only what the T component renders, never nested', () => {
    for (const [key, msg] of toolEnglish) {
      if (PLURAL.test(key)) expect(toolEnglish.some(([k]) => k === `${baseKey(key)}_other`), key).toBe(true);
      // The operations' own words are shown as text; the pages' go through T.
      if (/^(tools|ops|landings)\./.test(key)) continue;
      const tags = [...msg.matchAll(/<\/?(\w+)>/g)].map((m) => m[1]);
      expect(tags.every((tag) => ['strong', 'em', 'kbd', 'code'].includes(tag!)), key).toBe(true);
    }
  });
});
