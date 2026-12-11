/**
 * Build-time renderer. vite.config.ts loads this through Vite's module runner
 * and writes one static HTML file per route, so every tool page ships its
 * real content (headings, copy, FAQ, links) and structured data to search
 * engines and to the first paint, before any JavaScript runs.
 *
 * The home page and the tool pages are also rendered in each language of
 * PAGE_LANGUAGES, in its folder (/ja/tools/merge-pdf), so search engines find
 * them in that language (docs/i18n-family.md §7).
 */
import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { applyLanguage, registerCatalogs } from './i18n/i18n';
import type { Messages } from './i18n/messages';
import { PAGE_LANGUAGES, inLanguage } from './i18n/pageLanguages';
import { LANDINGS } from './landing/landings';
import { createRegistry } from './modules';
import { App } from './ui/App';
import { headTags, pageMeta, type PageMeta } from './ui/meta';
import { hasLanguageCopies, parseRoute, setRenderPath, withBase } from './ui/router';

export interface PrerenderedPage {
  /** App path, e.g. "/tools/csv-to-json" or "/ja/tools/csv-to-json". */
  path: string;
  /** Output file relative to the build directory. */
  file: string;
  /** The language it is in: its folder, or "en". */
  lang: string;
  html: string;
  title: string;
  description: string;
  head: string;
  /** Its canonical address and copies, for sitemap.xml. */
  meta: PageMeta;
}

export function routes(): { path: string; file: string }[] {
  return [
    { path: '/', file: 'index.html' },
    { path: '/library', file: 'library.html' },
    { path: '/licences', file: 'licences.html' },
    { path: '/privacy', file: 'privacy.html' },
    // "tools/x.html", not "tools/x/index.html": GitHub Pages serves /tools/x from
    // x.html directly, while a folder would answer /tools/x with a redirect to /tools/x/.
    ...LANDINGS.map((l) => ({ path: `/tools/${l.slug}`, file: `tools/${l.slug}.html` })),
    // Operation URLs keep working; their canonical URL is the primary landing.
    ...createRegistry()
      .list()
      .map((op) => ({ path: `/tools/${op.id}`, file: `tools/${op.id}.html` })),
    { path: '/404', file: '404.html' },
  ];
}

/**
 * The routes of a language's folder: the pages that have a copy in each language. Its home page
 * is "/ja/", served from ja/index.html (as GitHub Pages answers /ja with a redirect to /ja/).
 */
export function languageRoutes(lang: string): { path: string; file: string }[] {
  return routes()
    .filter(({ path }) => hasLanguageCopies(parseRoute(withBase(path, '/'), '/')))
    .map(({ path, file }) => ({ path: inLanguage(path, lang), file: `${lang}/${file}` }));
}

// The translations, read at build time (in the browser they load when chosen: main.tsx).
const langOf = (path: string) => path.match(/([^/]+)\.json$/)![1]!;
const uiCatalogs = import.meta.glob<Messages>(['./locales/*.json', '!./locales/en.json'], { eager: true, import: 'default' });
const toolCatalogs = import.meta.glob<Messages>(['./locales/tools/*.json', '!./locales/tools/en.json'], { eager: true, import: 'default' });
const toolCatalog = (lang: string) => Object.entries(toolCatalogs).find(([path]) => langOf(path) === lang)?.[1];

export async function prerender(siteUrl: string): Promise<PrerenderedPage[]> {
  registerCatalogs(Object.fromEntries(Object.entries(uiCatalogs).map(([path, ui]) => [langOf(path), async () => ({ ...toolCatalog(langOf(path)), ...ui })])));
  const pages: PrerenderedPage[] = [];
  for (const lang of ['', ...PAGE_LANGUAGES]) {
    // The interface's words and the tools' (tm), in this language, with its number format.
    const using = await applyLanguage(lang || 'en', [], '', '');
    if (using !== (lang || 'en')) throw new Error(`The ${lang} translation could not be loaded for the pre-rendered pages.`);
    for (const { path, file } of lang ? languageRoutes(lang) : routes()) {
      const urlPath = withBase(path);
      setRenderPath(urlPath);
      const meta = pageMeta(parseRoute(urlPath), siteUrl, lang);
      const html = renderToString(
        <StrictMode>
          <App path={urlPath} />
        </StrictMode>,
      );
      pages.push({
        path,
        file,
        lang: lang || 'en',
        html,
        title: meta.title,
        description: meta.description,
        head: headTags(meta, siteUrl),
        meta,
      });
    }
  }
  await applyLanguage('en', [], '', '');
  setRenderPath('/');
  return pages;
}
export { sitemapXml } from './ui/meta';
