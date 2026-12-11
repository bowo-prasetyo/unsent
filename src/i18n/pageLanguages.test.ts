// The pages for search engines in each language (docs/i18n-family.md §7): their addresses, how the
// app reads them, and what their <head> and the sitemap tell search engines.
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LANDINGS } from '../landing/landings';
import { headTags, pageMeta, sitemapXml } from '../ui/meta';
import { languageCopyPath, parseRoute } from '../ui/router';
import { INDEXED_LANGUAGES, PAGE_LANGUAGES, inLanguage, indexedLanguages, isIndexedLanguage, ogLocale, pageLanguage } from './pageLanguages';
import { applyLanguage, registerCatalogs } from './i18n';
import ja from '../locales/ja.json';
import jaTools from '../locales/tools/ja.json';

const site = 'https://example.org/unsent/';
const B = '/unsent/';

describe('the languages', () => {
  it('are the translations there are, and only reviewed ones are indexed', () => {
    const translations = readdirSync(new URL('../locales/', import.meta.url))
      .filter((f) => f.endsWith('.json') && f !== 'en.json')
      .map((f) => f.replace(/\.json$/, ''))
      .sort();
    expect([...PAGE_LANGUAGES].sort()).toEqual(translations);
    for (const lang of INDEXED_LANGUAGES) expect(PAGE_LANGUAGES).toContain(lang);
  });

  it('no page has a language code for a name (§7.1)', () => {
    for (const l of LANDINGS) expect(PAGE_LANGUAGES, l.slug).not.toContain(l.slug);
    for (const page of ['library', 'licences', 'licenses', 'privacy', 'tools', 'assets']) expect(PAGE_LANGUAGES).not.toContain(page);
  });

  it('name their Open Graph locales', () => {
    expect(ogLocale('')).toBe('en_US');
    expect(ogLocale('ja')).toBe('ja_JP');
    expect(ogLocale('id')).toBe('id_ID');
  });
});

describe('addresses', () => {
  it('a folder after the base names the language; English has none', () => {
    expect(pageLanguage('/unsent/ja/tools/merge-pdf', B)).toBe('ja');
    expect(pageLanguage('/unsent/id/', B)).toBe('id');
    expect(pageLanguage('/unsent/id', B)).toBe('id');
    expect(pageLanguage('/unsent/tools/merge-pdf', B)).toBe('');
    expect(pageLanguage('/unsent/fr/tools/merge-pdf', B)).toBe('');
    expect(pageLanguage('/ja/tools/merge-pdf', B)).toBe('');
    expect(pageLanguage('/ja/tools/merge-pdf', '/')).toBe('ja');
  });

  it('the home page and the tool pages have a copy in each language, with the same English slugs', () => {
    expect(parseRoute('/unsent/ja/', B)).toEqual({ page: 'home' });
    expect(parseRoute('/unsent/ja', B)).toEqual({ page: 'home' });
    expect(parseRoute('/unsent/ja/index.html', B)).toEqual({ page: 'home' });
    expect(parseRoute('/unsent/ja/tools/merge-pdf', B)).toEqual({ page: 'landing', slug: 'merge-pdf' });
    expect(parseRoute('/unsent/id/tools/merge-pdf.html', B)).toEqual({ page: 'landing', slug: 'merge-pdf' });
    expect(parseRoute('/unsent/id/tools/pdf.merge', B)).toEqual({ page: 'tool', opId: 'pdf.merge' });
  });

  it('the other pages have one address in every language (§7.6)', () => {
    expect(parseRoute('/unsent/ja/library', B)).toEqual({ page: 'not-found' });
    expect(parseRoute('/unsent/ja/privacy', B)).toEqual({ page: 'not-found' });
    expect(parseRoute('/unsent/ja/licences', B)).toEqual({ page: 'not-found' });
    expect(parseRoute('/unsent/ja/ja/tools/merge-pdf', B)).toEqual({ page: 'not-found' });
    expect(parseRoute('/unsent/ja/id/', B)).toEqual({ page: 'not-found' });
  });

  it('a page in another language is its copy there, where it has one', () => {
    expect(languageCopyPath('/unsent/tools/merge-pdf', 'ja', B)).toBe('/unsent/ja/tools/merge-pdf');
    expect(languageCopyPath('/unsent/ja/tools/merge-pdf', 'en', B)).toBe('/unsent/tools/merge-pdf');
    expect(languageCopyPath('/unsent/ja/tools/merge-pdf', 'id', B)).toBe('/unsent/id/tools/merge-pdf');
    expect(languageCopyPath('/unsent/ja/', 'en', B)).toBe('/unsent/');
    expect(languageCopyPath('/unsent/', 'id', B)).toBe('/unsent/id/');
    expect(languageCopyPath('/unsent/id/tools/pdf.merge', 'ja', B)).toBe('/unsent/ja/tools/pdf.merge');
    // The pseudo-language has no copies: the English page, which then turns to it.
    expect(languageCopyPath('/unsent/ja/tools/merge-pdf', 'en-XA', B)).toBe('/unsent/tools/merge-pdf');
    expect(languageCopyPath('/unsent/library', 'ja', B)).toBeNull();
    expect(inLanguage('/', 'ja')).toBe('/ja/');
    expect(inLanguage('/tools/x', 'en')).toBe('/tools/x');
  });
});

describe('the folder decides the language (§2.1, §7.5)', () => {
  registerCatalogs({ ja: async () => ({ ...jaTools, ...ja }) });

  it('before the family’s choice and the browser, after ?lang=', async () => {
    expect(await applyLanguage('', ['en-GB'], '', '/ja/tools/merge-pdf')).toBe('ja');
    expect(await applyLanguage('en', ['en-GB'], '', '/ja/tools/merge-pdf')).toBe('ja');
    expect(await applyLanguage('ja', ['en-GB'], '', '/tools/merge-pdf')).toBe('ja');
    expect(await applyLanguage('', ['en-GB'], '', '/tools/merge-pdf')).toBe('en');
    expect(await applyLanguage('', ['en-GB'], '?lang=en-XA', '/ja/tools/merge-pdf')).toBe('en-XA');
    await applyLanguage('en', [], '', '');
  });
});

describe('what search engines are told', () => {
  const reviewed = ['ja'];

  it('a copy in a language not yet reviewed is not indexed, and English names no copies', () => {
    const copy = pageMeta(parseRoute('/ja/tools/merge-pdf', '/'), site, 'ja', []);
    expect(copy.canonicalPath).toBeNull();
    const tags = headTags(copy, site);
    expect(tags).toContain('<meta name="robots" content="noindex" />');
    expect(tags).not.toContain('hreflang');
    expect(tags).toContain('<meta property="og:locale" content="ja_JP" />');
    const english = headTags(pageMeta(parseRoute('/tools/merge-pdf', '/'), site, '', []), site);
    expect(english).toContain('<link rel="canonical" href="https://example.org/unsent/tools/merge-pdf" />');
    expect(english).not.toContain('hreflang');
    expect(english).not.toContain('og:locale:alternate');
  });

  it('once reviewed, every copy names itself canonical and all the copies, English as the default (§7.4)', () => {
    expect(indexedLanguages(reviewed)).toEqual(['en', 'ja']);
    expect(isIndexedLanguage('id', reviewed)).toBe(false);
    const meta = pageMeta(parseRoute('/ja/tools/merge-pdf', '/'), site, 'ja', reviewed);
    expect(meta.canonicalPath).toBe('/ja/tools/merge-pdf');
    const tags = headTags(meta, site);
    expect(tags).toContain('<link rel="canonical" href="https://example.org/unsent/ja/tools/merge-pdf" />');
    expect(tags).toContain('<link rel="alternate" hreflang="en" href="https://example.org/unsent/tools/merge-pdf" />');
    expect(tags).toContain('<link rel="alternate" hreflang="ja" href="https://example.org/unsent/ja/tools/merge-pdf" />');
    expect(tags).toContain('<link rel="alternate" hreflang="x-default" href="https://example.org/unsent/tools/merge-pdf" />');
    expect(tags).not.toContain('hreflang="id"');
    expect(tags).toContain('<meta property="og:locale" content="ja_JP" />');
    expect(tags).toContain('<meta property="og:locale:alternate" content="en_US" />');
    // The structured data's addresses are the copy's.
    expect(tags).toContain('"url":"https://example.org/unsent/ja/tools/merge-pdf"');

    const english = headTags(pageMeta(parseRoute('/tools/merge-pdf', '/'), site, '', reviewed), site);
    expect(english).toContain('<link rel="alternate" hreflang="ja" href="https://example.org/unsent/ja/tools/merge-pdf" />');
    expect(english).toContain('<meta property="og:locale:alternate" content="ja_JP" />');

    const home = pageMeta(parseRoute('/ja/', '/'), site, 'ja', reviewed);
    expect(home.canonicalPath).toBe('/ja/');
    expect(home.alternates).toEqual([
      { lang: 'en', path: '/' },
      { lang: 'ja', path: '/ja/' },
    ]);
  });

  it('an operation page points to its landing in the same language, and pages without copies name none', () => {
    expect(pageMeta(parseRoute('/ja/tools/pdf.merge', '/'), site, 'ja', reviewed).canonicalPath).toBe('/ja/tools/merge-pdf');
    expect(pageMeta(parseRoute('/privacy', '/'), site, '', reviewed).alternates).toEqual([]);
    expect(pageMeta(parseRoute('/library', '/'), site, '', reviewed).canonicalPath).toBeNull();
  });

  it('the sitemap lists indexed pages, with their copies as alternates', () => {
    const page = (path: string, lang: string, indexed: string[]) => ({ path, meta: pageMeta(parseRoute(path, '/'), site, lang, indexed) });
    const none = sitemapXml([page('/tools/merge-pdf', '', []), page('/ja/tools/merge-pdf', 'ja', []), page('/tools/pdf.merge', '', [])], site);
    expect(none).toContain('<url><loc>https://example.org/unsent/tools/merge-pdf</loc></url>');
    expect(none).not.toContain('/ja/');
    expect(none).not.toContain('pdf.merge');
    expect(none).not.toContain('xhtml');

    const xml = sitemapXml([page('/tools/merge-pdf', '', reviewed), page('/ja/tools/merge-pdf', 'ja', reviewed), page('/id/tools/merge-pdf', 'id', reviewed)], site);
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(xml).toContain('<loc>https://example.org/unsent/ja/tools/merge-pdf</loc>');
    expect(xml).not.toContain('/id/');
    expect(xml.match(/hreflang="x-default"/g)).toHaveLength(2);
    expect(xml).toContain('<xhtml:link rel="alternate" hreflang="ja" href="https://example.org/unsent/ja/tools/merge-pdf" />');
  });
});
