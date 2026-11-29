import { describe, expect, it } from 'vitest';
import { parseRoute, withBase } from './router';

describe('router', () => {
  it.each(['/', '/files/'])('parses routes under base %s', (base) => {
    expect(parseRoute(base, base)).toEqual({ page: 'home' });
    expect(parseRoute(`${base}index.html`, base)).toEqual({ page: 'home' });
    expect(parseRoute(`${base}tools/pdf.merge`, base)).toEqual({ page: 'tool', opId: 'pdf.merge' });
    expect(parseRoute(`${base}tools/pdf.merge/`, base)).toEqual({ page: 'tool', opId: 'pdf.merge' });
    expect(parseRoute(`${base}nope`, base)).toEqual({ page: 'not-found' });
  });

  it('treats paths outside the base as not found', () => {
    expect(parseRoute('/tools/pdf.merge', '/files/')).toEqual({ page: 'not-found' });
    expect(parseRoute('/files', '/files/')).toEqual({ page: 'home' });
  });

  it('builds paths under the base', () => {
    expect(withBase('/tools/pdf.split', '/files/')).toBe('/files/tools/pdf.split');
    expect(withBase('/', '/files/')).toBe('/files/');
    expect(withBase('/', '/')).toBe('/');
  });
});

describe('landing routes', () => {
  it('distinguishes landing slugs from operation ids', () => {
    expect(parseRoute('/files/tools/csv-to-json', '/files/')).toEqual({ page: 'landing', slug: 'csv-to-json' });
    expect(parseRoute('/files/tools/merge-pdf/', '/files/')).toEqual({ page: 'landing', slug: 'merge-pdf' });
    expect(parseRoute('/files/tools/merge-pdf.html', '/files/')).toEqual({ page: 'landing', slug: 'merge-pdf' });
    expect(parseRoute('/files/tools/pdf.merge.html', '/files/')).toEqual({ page: 'tool', opId: 'pdf.merge' });
    expect(parseRoute('/files/tools/pdf.merge', '/files/')).toEqual({ page: 'tool', opId: 'pdf.merge' });
    expect(parseRoute('/files/tools/Bad_Slug', '/files/')).toEqual({ page: 'not-found' });
    expect(parseRoute('/files/tools/-x', '/files/')).toEqual({ page: 'not-found' });
  });
});
