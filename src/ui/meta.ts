import { landingBySlug, primaryLanding, type Landing } from '../landing/landings';
import { MODULES } from '../modules';
import { hasLanguageCopies, type Route } from './router';
import { INDEXED_LANGUAGES, inLanguage, indexedLanguages, isIndexedLanguage, ogLocale } from '../i18n/pageLanguages';
import { tm } from '../i18n/messages';
import { landingFaq, landingText, moduleTitle } from '../i18n/opText';

import { BRAND_NAME, TAGLINE } from '../brand/brand';

export const SITE_NAME = BRAND_NAME;
export { TAGLINE };
/** The social image, relative to the site root. */
export const OG_IMAGE = { path: 'og-image.png', width: 1200, height: 630, alt: `${BRAND_NAME}: every file task, nothing sent. ${TAGLINE}.` };
const homeDescription = () => tm('meta.homeDescription', 'Private PDF, image, ZIP, CSV/JSON/XML/YAML and file tools that run in your browser. Free, no upload, no sign-up, works offline.');

/** Resolve the landing a route shows: a landing slug, or an operation's primary landing. */
export function landingFor(route: Route): Landing | undefined {
  if (route.page === 'landing') return landingBySlug(route.slug);
  if (route.page === 'tool') return primaryLanding(route.opId);
  return undefined;
}

export interface PageMeta {
  title: string;
  description: string;
  /** App path of the canonical URL ("/tools/merge-pdf", "/ja/tools/merge-pdf"), or null to not index. */
  canonicalPath: string | null;
  jsonLd: object[];
  /** The page's language folder ('' for English). */
  lang: string;
  /** The page's copies put before search engines, English first, for hreflang links (docs/i18n-family.md §7.4); none when it has no others. */
  alternates: { lang: string; path: string }[];
}

/**
 * Title, description, canonical URL and structured data for a page in a language folder ('' for
 * English); shared by the pre-renderer and the client. The words come from tm, in the language in
 * use. A copy in a language not yet reviewed is not indexed (`indexed`, pageLanguages.ts).
 */
export function pageMeta(route: Route, siteUrl = '', lang = '', indexed: readonly string[] = INDEXED_LANGUAGES): PageMeta {
  const meta = metaIn(route, siteUrl, lang);
  const english = meta.canonicalPath && lang ? meta.canonicalPath.slice(lang.length + 1) : meta.canonicalPath;
  if (!isIndexedLanguage(lang, indexed)) return { ...meta, canonicalPath: null, alternates: [] };
  const languages = indexedLanguages(indexed);
  const alternates = english && hasLanguageCopies(route) && languages.length > 1 ? languages.map((l) => ({ lang: l, path: inLanguage(english, l) })) : [];
  return { ...meta, alternates };
}

function metaIn(route: Route, siteUrl: string, lang: string): Omit<PageMeta, 'alternates'> {
  const local = (path: string) => inLanguage(path, lang);
  const abs = (path: string) => (siteUrl ? siteUrl.replace(/\/$/, '') + local(path) : local(path));
  const meta = metaFor(route, abs);
  return { ...meta, lang, canonicalPath: meta.canonicalPath ? local(meta.canonicalPath) : null };
}

function metaFor(route: Route, abs: (path: string) => string): Omit<PageMeta, 'alternates' | 'lang'> {
  const landing = landingFor(route);
  if (landing) {
    const path = `/tools/${landing.slug}`;
    const module = MODULES.find((m) => landing.opId.startsWith(`${m.id}.`));
    const title = landingText(landing, 'title');
    const description = landingText(landing, 'description');
    return {
      title: tm('meta.landingTitle', '{{title}} — free, private, no upload | {{app}}', { title, app: SITE_NAME }),
      description,
      canonicalPath: path,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebApplication',
          name: title,
          description,
          url: abs(path),
          applicationCategory: 'UtilitiesApplication',
          operatingSystem: 'Any (runs in a web browser)',
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
          isAccessibleForFree: true,
        },
        {
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: landing.faq.map((_, i) => landingFaq(landing, i)).map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: tm('meta.allTools', 'All tools'), item: abs('/') },
            { '@type': 'ListItem', position: 2, name: module ? moduleTitle(module) : tm('meta.tools', 'Tools') },
            { '@type': 'ListItem', position: 3, name: title, item: abs(path) },
          ],
        },
      ],
    };
  }
  if (route.page === 'home') {
    return {
      title: tm('meta.homeTitle', '{{app}} — file tools that never upload', { app: SITE_NAME }),
      description: homeDescription(),
      canonicalPath: '/',
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: SITE_NAME,
          url: abs('/'),
          description: homeDescription(),
        },
      ],
    };
  }
  if (route.page === 'library') {
    // Personal and empty until the browser fills it: never indexed.
    return { title: tm('meta.libraryTitle', 'Your library | {{app}}', { app: SITE_NAME }), description: tm('meta.libraryDescription', 'Your saved workflows and recent runs, stored in this browser only.'), canonicalPath: null, jsonLd: [] };
  }
  if (route.page === 'licences') {
    return {
      title: tm('meta.licencesTitle', 'Licences and open source | {{app}}', { app: SITE_NAME }),
      description: tm('meta.licencesDescription', '{{app}} is free software under the Mozilla Public License 2.0. The open-source libraries it includes, their versions, licences and source code.', { app: SITE_NAME }),
      canonicalPath: '/licences',
      jsonLd: [],
    };
  }
  if (route.page === 'privacy') {
    return {
      title: tm('meta.privacyTitle', 'Privacy | {{app}}', { app: SITE_NAME }),
      description: tm('meta.privacyDescription', 'Your files never leave your device: {{app}} opens and processes them in your browser. What the site counts, and how to turn it off.', { app: SITE_NAME }),
      canonicalPath: '/privacy',
      jsonLd: [],
    };
  }
  return { title: tm('meta.notFoundTitle', 'Page not found | {{app}}', { app: SITE_NAME }), description: homeDescription(), canonicalPath: null, jsonLd: [] };
}

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Head tags for the static HTML. `<` is escaped in JSON-LD so it can never close the script element. */
export function headTags(meta: PageMeta, siteUrl: string): string {
  const url = meta.canonicalPath && siteUrl ? siteUrl.replace(/\/$/, '') + meta.canonicalPath : null;
  // Social previews need an absolute image URL, so the image is only announced when SITE_URL is known.
  const image = siteUrl ? siteUrl.replace(/\/?$/, '/') + OG_IMAGE.path : null;
  const absolute = (path: string) => siteUrl.replace(/\/$/, '') + path;
  const tags = [
    url ? `<link rel="canonical" href="${escapeAttr(url)}" />` : '<meta name="robots" content="noindex" />',
    // Every copy names all of them, and English as the default (docs/i18n-family.md §7.4).
    ...(url ? meta.alternates.map((a) => `<link rel="alternate" hreflang="${a.lang}" href="${escapeAttr(absolute(a.path))}" />`) : []),
    url && meta.alternates.length ? `<link rel="alternate" hreflang="x-default" href="${escapeAttr(absolute(meta.alternates[0]!.path))}" />` : '',
    `<meta property="og:locale" content="${ogLocale(meta.lang)}" />`,
    ...meta.alternates.filter((a) => a.lang !== (meta.lang || 'en')).map((a) => `<meta property="og:locale:alternate" content="${ogLocale(a.lang)}" />`),
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:title" content="${escapeAttr(meta.title)}" />`,
    `<meta property="og:description" content="${escapeAttr(meta.description)}" />`,
    url ? `<meta property="og:url" content="${escapeAttr(url)}" />` : '',
    image ? `<meta property="og:image" content="${escapeAttr(image)}" />` : '',
    image ? `<meta property="og:image:width" content="${OG_IMAGE.width}" />` : '',
    image ? `<meta property="og:image:height" content="${OG_IMAGE.height}" />` : '',
    image ? `<meta property="og:image:alt" content="${escapeAttr(OG_IMAGE.alt)}" />` : '',
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />`,
    ...meta.jsonLd.map((d) => `<script type="application/ld+json">${JSON.stringify(d).replace(/</g, '\\u003c')}</script>`),
  ];
  return tags.filter(Boolean).map((t) => `    ${t}`).join('\n');
}

/**
 * sitemap.xml: every indexable page, with its copies in the other languages as alternates
 * (docs/i18n-family.md §7.4). `pages` are app paths with their meta.
 */
export function sitemapXml(pages: { path: string; meta: PageMeta }[], siteUrl: string): string {
  const absolute = (path: string) => escapeAttr(siteUrl.replace(/\/$/, '') + path);
  const urls = pages
    .filter((p) => p.meta.canonicalPath === p.path)
    .map(({ path, meta }) => {
      if (!meta.alternates.length) return `  <url><loc>${absolute(path)}</loc></url>`;
      const links = [...meta.alternates.map((a) => [a.lang, a.path]), ['x-default', meta.alternates[0]!.path]].map(
        ([hreflang, href]) => `    <xhtml:link rel="alternate" hreflang="${hreflang}" href="${absolute(href!)}" />`,
      );
      return `  <url>\n    <loc>${absolute(path)}</loc>\n${links.join('\n')}\n  </url>`;
    });
  const xhtml = pages.some((p) => p.meta.alternates.length) ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : '';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${xhtml}>\n${urls.join('\n')}\n</urlset>\n`;
}
