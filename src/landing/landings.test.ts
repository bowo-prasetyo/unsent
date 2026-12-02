import { describe, expect, it } from 'vitest';
import { createRegistry } from '../modules';
import { validateParam } from '../core/params';
import { pageMeta, headTags } from '../ui/meta';
import { parseRoute } from '../ui/router';
import { LANDINGS, landingBySlug, primaryLanding } from './landings';

const registry = createRegistry();

describe('landing catalogue', () => {
  it('has unique, URL-safe slugs that are not operation ids', () => {
    const slugs = LANDINGS.map((l) => l.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) {
      expect(slug, slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(parseRoute(`/tools/${slug}`, '/')).toEqual({ page: 'landing', slug });
    }
  });

  it('gives every operation exactly one primary landing', () => {
    for (const op of registry.list()) {
      expect(LANDINGS.filter((l) => l.opId === op.id && l.primary).length, op.id).toBe(1);
    }
  });

  it.each(LANDINGS.map((l) => [l.slug, l] as const))('%s: preset settings are valid for its operation', (_slug, landing) => {
    const op = registry.require(landing.opId);
    for (const [key, value] of Object.entries(landing.params ?? {})) {
      const def = op.params.find((p) => p.key === key);
      expect(def, `${landing.slug}: unknown setting "${key}"`).toBeDefined();
      expect(validateParam(def!, value), `${landing.slug}.${key}`).toBeNull();
    }
  });

  it('only links to pages that exist, never to itself', () => {
    for (const l of LANDINGS) {
      for (const r of l.related) {
        expect(landingBySlug(r), `${l.slug} -> ${r}`).toBeDefined();
        expect(r).not.toBe(l.slug);
      }
    }
  });

  it('has search-friendly copy', () => {
    for (const l of LANDINGS) {
      expect(l.description.length, l.slug).toBeGreaterThanOrEqual(100);
      expect(l.description.length, l.slug).toBeLessThanOrEqual(170);
      expect(l.faq.length, l.slug).toBeGreaterThan(0);
      expect(l.faq[0]!.q).toMatch(/uploaded/);
    }
  });

  it('conversion pages preset the target format and match their slug', () => {
    const fmt = { jpg: 'jpeg', png: 'png', webp: 'webp', avif: 'avif', json: 'json', csv: 'csv', xml: 'xml', yaml: 'yaml', excel: 'xlsx' } as Record<string, string>;
    for (const l of LANDINGS.filter((x) => /-to-/.test(x.slug) && x.opId === 'data.convert' || /-to-/.test(x.slug) && x.opId === 'image.convert')) {
      const to = l.slug.split('-to-')[1]!;
      expect(l.params?.to ?? l.params?.format, l.slug).toBe(fmt[to]);
    }
  });
});

describe('page metadata', () => {
  const site = 'https://example.org/unsent/';

  it('uses the primary landing as canonical for operation URLs', () => {
    expect(pageMeta(parseRoute('/tools/pdf.merge', '/'), site).canonicalPath).toBe('/tools/merge-pdf');
    expect(pageMeta(parseRoute('/tools/csv-to-json', '/'), site).canonicalPath).toBe('/tools/csv-to-json');
    expect(primaryLanding('data.convert')?.slug).toBe('data-converter');
  });

  it('marks unknown pages noindex', () => {
    const meta = pageMeta(parseRoute('/tools/nope', '/'), site);
    expect(meta.canonicalPath).toBeNull();
    expect(headTags(meta, site)).toContain('<meta name="robots" content="noindex" />');
  });

  it('emits canonical, Open Graph and safe JSON-LD', () => {
    const tags = headTags(pageMeta(parseRoute('/tools/json-to-xml', '/'), site), site);
    expect(tags).toContain('<link rel="canonical" href="https://example.org/unsent/tools/json-to-xml" />');
    expect(tags).toContain('<meta property="og:title" content="JSON to XML converter — free, private, no upload | Unsent" />');
    // Copy mentions "<item>"; it must not be able to close the script element.
    const ld = [...tags.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => m[1]!);
    expect(ld).toHaveLength(3);
    expect(ld.join('')).not.toContain('<');
    expect(JSON.parse(ld[1]!)['@type']).toBe('FAQPage');
  });

  it('announces the social image only with an absolute site URL', () => {
    const meta = pageMeta(parseRoute('/tools/merge-pdf', '/'), site);
    const tags = headTags(meta, site);
    expect(tags).toContain('<meta property="og:image" content="https://example.org/unsent/og-image.png" />');
    expect(tags).toContain('<meta property="og:image:width" content="1200" />');
    expect(tags).toContain('<meta name="twitter:card" content="summary_large_image" />');
    const local = headTags(meta, '');
    expect(local).not.toContain('og:image');
    expect(local).toContain('<meta name="twitter:card" content="summary" />');
  });
});

describe('links to Unsaid', () => {
  it('come from landing pages that exist, and go to Unsaid page slugs', async () => {
    const { UNSAID_PAGES, UNSAID_URL, unsaidPage } = await import('./sister');
    for (const [slug, page] of Object.entries(UNSAID_PAGES)) {
      expect(landingBySlug(slug), slug).toBeDefined();
      expect(page.slug, slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(page.title.length, slug).toBeGreaterThan(0);
    }
    expect(unsaidPage('json-to-csv')).toBe(`${UNSAID_URL}json-to-csv`);
  });

  it('are described well enough for scripts/check-sister-links.mjs to check them in both apps', async () => {
    const SISTER = (await import('./sister-links.json')).default;
    expect(SISTER.sister).toBe('Unsaid');
    expect(SISTER.repo).toBe('bowo-prasetyo/unsaid');
    expect(SISTER.list).toMatch(/\.json$/);
    expect(SISTER.site).toMatch(/^https:\/\/.+\/$/);
    expect(SISTER.page).toContain('{slug}');
    for (const [slug, page] of Object.entries(SISTER.links)) {
      expect(Object.keys(page).every((k) => ['slug', 'title', 'does'].includes(k)), slug).toBe(true);
    }
  });
});
