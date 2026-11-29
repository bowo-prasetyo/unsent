import { landingBySlug, primaryLanding, type Landing } from '../landing/landings';
import { MODULES } from '../modules';
import type { Route } from './router';

export const SITE_NAME = 'Unsent';
export const TAGLINE = 'File tools that never upload';
const HOME_DESCRIPTION = 'Private PDF, image, ZIP, CSV/JSON/XML/YAML and file tools that run in your browser. Free, no upload, no sign-up, works offline.';

/** Resolve the landing a route shows: a landing slug, or an operation's primary landing. */
export function landingFor(route: Route): Landing | undefined {
  if (route.page === 'landing') return landingBySlug(route.slug);
  if (route.page === 'tool') return primaryLanding(route.opId);
  return undefined;
}

export interface PageMeta {
  title: string;
  description: string;
  /** App path of the canonical URL ("/tools/merge-pdf"), or null to not index. */
  canonicalPath: string | null;
  jsonLd: object[];
}

/** Title, description, canonical URL and structured data for a page; shared by the pre-renderer and the client. */
export function pageMeta(route: Route, siteUrl = ''): PageMeta {
  const landing = landingFor(route);
  const abs = (path: string) => (siteUrl ? siteUrl.replace(/\/$/, '') + path : path);
  if (landing) {
    const path = `/tools/${landing.slug}`;
    const module = MODULES.find((m) => landing.opId.startsWith(`${m.id}.`));
    return {
      title: `${landing.title} — free, private, no upload | ${SITE_NAME}`,
      description: landing.description,
      canonicalPath: path,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebApplication',
          name: landing.title,
          description: landing.description,
          url: abs(path),
          applicationCategory: 'UtilitiesApplication',
          operatingSystem: 'Any (runs in a web browser)',
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
          isAccessibleForFree: true,
        },
        {
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: landing.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'All tools', item: abs('/') },
            { '@type': 'ListItem', position: 2, name: module?.title ?? 'Tools' },
            { '@type': 'ListItem', position: 3, name: landing.title, item: abs(path) },
          ],
        },
      ],
    };
  }
  if (route.page === 'home') {
    return {
      title: `${SITE_NAME} — ${TAGLINE.toLowerCase()}`,
      description: HOME_DESCRIPTION,
      canonicalPath: '/',
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: SITE_NAME,
          url: abs('/'),
          description: HOME_DESCRIPTION,
        },
      ],
    };
  }
  if (route.page === 'library') {
    // Personal and empty until the browser fills it: never indexed.
    return { title: `Your library | ${SITE_NAME}`, description: 'Your saved recipes and recent runs, stored in this browser only.', canonicalPath: null, jsonLd: [] };
  }
  return { title: `Page not found | ${SITE_NAME}`, description: HOME_DESCRIPTION, canonicalPath: null, jsonLd: [] };
}

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Head tags for the static HTML. `<` is escaped in JSON-LD so it can never close the script element. */
export function headTags(meta: PageMeta, siteUrl: string): string {
  const url = meta.canonicalPath && siteUrl ? siteUrl.replace(/\/$/, '') + meta.canonicalPath : null;
  const tags = [
    url ? `<link rel="canonical" href="${escapeAttr(url)}" />` : '<meta name="robots" content="noindex" />',
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:title" content="${escapeAttr(meta.title)}" />`,
    `<meta property="og:description" content="${escapeAttr(meta.description)}" />`,
    url ? `<meta property="og:url" content="${escapeAttr(url)}" />` : '',
    `<meta name="twitter:card" content="summary" />`,
    ...meta.jsonLd.map((d) => `<script type="application/ld+json">${JSON.stringify(d).replace(/</g, '\\u003c')}</script>`),
  ];
  return tags.filter(Boolean).map((t) => `    ${t}`).join('\n');
}
