import { describe, expect, it } from 'vitest';
import { onLinkClick, parseRoute, setLeaveGuard, withBase } from './router';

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

  it('lets links navigate the ordinary way while a leave guard is set, so the browser can ask first', () => {
    let prevented = false;
    const click = {
      defaultPrevented: false,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      currentTarget: { getAttribute: () => '/library' },
      preventDefault: () => (prevented = true),
    } as unknown as React.MouseEvent<HTMLAnchorElement>;
    const remove = setLeaveGuard(() => true);
    onLinkClick(click);
    expect(prevented).toBe(false);
    remove();
    // Without a guard the click is intercepted (navigate() itself needs a window, so stop there).
    expect(() => onLinkClick(click)).toThrow();
    expect(prevented).toBe(true);
  });
});
