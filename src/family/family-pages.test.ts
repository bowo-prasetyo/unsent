import { describe, expect, it } from 'vitest';
import LIST from './family-pages.json';
import { UNSAID_FOR_KIND } from './targets';

// family-pages.json lists the family pages Unsent links or hands files to, for
// scripts/check-family-links.mjs (here and in the other three apps' CI).
describe('family-pages.json', () => {
  it('is a valid list for this app', () => {
    expect(LIST.self).toBe('unsent');
    expect(LIST.page).toContain('{slug}');
    for (const [app, pages] of Object.entries(LIST.links)) {
      expect(['unsaid', 'intact', 'plumb'], app).toContain(app);
      for (const page of pages) expect(page, app).toMatch(/^(|[a-z0-9]+(?:-[a-z0-9]+)*)$/);
    }
  });

  it('lists every Unsaid page "Open in Unsaid" opens', () => {
    for (const { slug } of Object.values(UNSAID_FOR_KIND)) expect(LIST.links.unsaid, slug).toContain(slug);
  });

  it('lists the home of every app the footer and the handoffs open', () => {
    for (const app of ['unsaid', 'intact', 'plumb'] as const) expect(LIST.links[app], app).toContain('');
  });
});
