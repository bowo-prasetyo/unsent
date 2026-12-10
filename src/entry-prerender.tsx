/**
 * Build-time renderer. vite.config.ts loads this through Vite's module runner
 * and writes one static HTML file per route, so every tool page ships its
 * real content (headings, copy, FAQ, links) and structured data to search
 * engines and to the first paint, before any JavaScript runs.
 */
import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { LANDINGS } from './landing/landings';
import { createRegistry } from './modules';
import { App } from './ui/App';
import { headTags, pageMeta } from './ui/meta';
import { parseRoute, withBase } from './ui/router';

export interface PrerenderedPage {
  /** App path, e.g. "/tools/csv-to-json". */
  path: string;
  /** Output file relative to the build directory. */
  file: string;
  html: string;
  title: string;
  description: string;
  head: string;
  /** Whether to list it in sitemap.xml. */
  indexable: boolean;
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

export function prerender(siteUrl: string): PrerenderedPage[] {
  return routes().map(({ path, file }) => {
    const urlPath = withBase(path);
    const meta = pageMeta(parseRoute(urlPath), siteUrl);
    const html = renderToString(
      <StrictMode>
        <App path={urlPath} />
      </StrictMode>,
    );
    return {
      path,
      file,
      html,
      title: meta.title,
      description: meta.description,
      head: headTags(meta, siteUrl),
      indexable: meta.canonicalPath === path,
    };
  });
}
