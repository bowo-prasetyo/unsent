import { describe, expect, it, vi } from 'vitest';
import { onLeaveRequest, onLinkClick, parseRoute, setLeaveGuard, withBase, type LeaveRequest } from './router';

describe('router', () => {
  it.each(['/', '/unsent/'])('parses routes under base %s', (base) => {
    expect(parseRoute(base, base)).toEqual({ page: 'home' });
    expect(parseRoute(`${base}index.html`, base)).toEqual({ page: 'home' });
    expect(parseRoute(`${base}tools/pdf.merge`, base)).toEqual({ page: 'tool', opId: 'pdf.merge' });
    expect(parseRoute(`${base}tools/pdf.merge/`, base)).toEqual({ page: 'tool', opId: 'pdf.merge' });
    expect(parseRoute(`${base}nope`, base)).toEqual({ page: 'not-found' });
    expect(parseRoute(`${base}licences`, base)).toEqual({ page: 'licences' });
    expect(parseRoute(`${base}licenses`, base)).toEqual({ page: 'licences' });
    expect(parseRoute(`${base}privacy`, base)).toEqual({ page: 'privacy' });
  });

  it('treats paths outside the base as not found', () => {
    expect(parseRoute('/tools/pdf.merge', '/unsent/')).toEqual({ page: 'not-found' });
    expect(parseRoute('/unsent', '/unsent/')).toEqual({ page: 'home' });
  });

  it('builds paths under the base', () => {
    expect(withBase('/tools/pdf.split', '/unsent/')).toBe('/unsent/tools/pdf.split');
    expect(withBase('/', '/unsent/')).toBe('/unsent/');
    expect(withBase('/', '/')).toBe('/');
  });
});

describe('landing routes', () => {
  it('distinguishes landing slugs from operation ids', () => {
    expect(parseRoute('/unsent/tools/csv-to-json', '/unsent/')).toEqual({ page: 'landing', slug: 'csv-to-json' });
    expect(parseRoute('/unsent/tools/merge-pdf/', '/unsent/')).toEqual({ page: 'landing', slug: 'merge-pdf' });
    expect(parseRoute('/unsent/tools/merge-pdf.html', '/unsent/')).toEqual({ page: 'landing', slug: 'merge-pdf' });
    expect(parseRoute('/unsent/tools/pdf.merge.html', '/unsent/')).toEqual({ page: 'tool', opId: 'pdf.merge' });
    expect(parseRoute('/unsent/tools/pdf.merge', '/unsent/')).toEqual({ page: 'tool', opId: 'pdf.merge' });
    expect(parseRoute('/unsent/tools/Bad_Slug', '/unsent/')).toEqual({ page: 'not-found' });
    expect(parseRoute('/unsent/tools/-x', '/unsent/')).toEqual({ page: 'not-found' });
  });

  it('asks before a link leaves a page that holds unsaved work, and goes only when told to', () => {
    const pushed: string[] = [];
    vi.stubGlobal('window', {
      location: { pathname: '/unsent/' },
      history: { pushState: (_s: unknown, _t: string, path: string) => pushed.push(path) },
      scrollTo: () => {},
    });
    try {
      let prevented = 0;
      const click = {
        defaultPrevented: false,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        currentTarget: { getAttribute: () => '/unsent/library' },
        preventDefault: () => prevented++,
      } as unknown as React.MouseEvent<HTMLAnchorElement>;
      const requests: (LeaveRequest | null)[] = [];
      const unsubscribe = onLeaveRequest((r) => requests.push(r));
      const removeGuard = setLeaveGuard(() => 'unsaved');

      onLinkClick(click);
      expect(prevented).toBe(1);
      expect(pushed).toEqual([]);
      expect(requests.map((r) => r?.reason)).toEqual(['unsaved']);
      requests[0]!.stay();
      expect(requests.at(-1)).toBeNull();
      expect(pushed).toEqual([]);

      onLinkClick(click);
      requests.at(-1)!.leave();
      expect(pushed).toEqual(['/unsent/library']);

      // Leaving removed the guard: the next link goes straight away.
      removeGuard();
      setLeaveGuard(() => null);
      onLinkClick({ ...click, currentTarget: { getAttribute: () => '/unsent/tools/merge-pdf' } } as unknown as React.MouseEvent<HTMLAnchorElement>);
      expect(pushed).toEqual(['/unsent/library', '/unsent/tools/merge-pdf']);
      unsubscribe();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
