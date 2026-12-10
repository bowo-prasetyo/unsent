import { beforeEach, describe, expect, it } from 'vitest';
import { COUNT_KEY, countPage, countState, countUrl, countedPath, resetCountPage, setCounting, type CountEnv } from './pageCount';

const URL = 'https://example.goatcounter.com/count';

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

const env = (over: Partial<CountEnv> = {}): CountEnv => ({ url: URL, nav: {}, storage: memoryStorage(), ...over });

describe('countState', () => {
  it('is none when the build has no counter, whatever else is true', () => {
    expect(countState(env({ url: '' }))).toBe('none');
    // The default test environment has no counter either.
    expect(countState()).toBe('none');
  });

  it('honours Global Privacy Control and Do Not Track', () => {
    expect(countState(env({ nav: { globalPrivacyControl: true } }))).toBe('browser');
    expect(countState(env({ nav: { doNotTrack: '1' } }))).toBe('browser');
    expect(countState(env({ nav: { doNotTrack: '0', globalPrivacyControl: false } }))).toBe('on');
  });

  it('skips automated browsers', () => {
    expect(countState(env({ nav: { webdriver: true } }))).toBe('automated');
  });

  it('is on by default and follows the reader’s choice', () => {
    const e = env();
    expect(countState(e)).toBe('on');
    expect(setCounting(false, e)).toBe(true);
    expect(e.storage?.getItem(COUNT_KEY)).toBe('off');
    expect(countState(e)).toBe('off');
    expect(setCounting(true, e)).toBe(true);
    expect(e.storage?.getItem(COUNT_KEY)).toBeNull();
    expect(countState(e)).toBe('on');
  });

  it('copes with storage that is missing or throws', () => {
    expect(countState(env({ storage: null }))).toBe('on');
    expect(setCounting(false, env({ storage: null }))).toBe(false);
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
    expect(countState(env({ storage: broken }))).toBe('on');
    expect(setCounting(false, env({ storage: broken }))).toBe(false);
  });
});

describe('countedPath', () => {
  it('names each page by a fixed name, never the address as typed', () => {
    expect(countedPath({ page: 'home' }, false)).toBe('/');
    expect(countedPath({ page: 'library' }, false)).toBe('/library');
    expect(countedPath({ page: 'licences' }, false)).toBe('/licences');
    expect(countedPath({ page: 'privacy' }, false)).toBe('/privacy');
    expect(countedPath({ page: 'landing', slug: 'merge-pdf' }, true)).toBe('/tools/merge-pdf');
    expect(countedPath({ page: 'tool', opId: 'pdf.merge' }, true)).toBe('/tools/pdf.merge');
    expect(countedPath({ page: 'landing', slug: 'my-secret-contract' }, false)).toBe('/404');
    expect(countedPath({ page: 'tool', opId: 'no.such' }, false)).toBe('/404');
    expect(countedPath({ page: 'not-found' }, false)).toBe('/404');
  });
});

describe('countPage', () => {
  beforeEach(() => resetCountPage());

  it('sends only the page name', () => {
    const sent: string[] = [];
    expect(countPage('/tools/merge-pdf', env(), (u) => sent.push(u))).toBe(true);
    expect(sent).toEqual(['https://example.goatcounter.com/count?p=%2Ftools%2Fmerge-pdf']);
    const params = new globalThis.URL(sent[0]!).searchParams;
    expect([...params.keys()]).toEqual(['p']);
  });

  it('counts a page shown twice in a row once', () => {
    const sent: string[] = [];
    const e = env();
    countPage('/', e, (u) => sent.push(u));
    countPage('/', e, (u) => sent.push(u));
    countPage('/library', e, (u) => sent.push(u));
    countPage('/', e, (u) => sent.push(u));
    expect(sent.map((u) => new globalThis.URL(u).searchParams.get('p'))).toEqual(['/', '/library', '/']);
  });

  it('sends nothing unless counting is on', () => {
    const sent: string[] = [];
    const off = env();
    setCounting(false, off);
    for (const e of [env({ url: '' }), env({ nav: { globalPrivacyControl: true } }), env({ nav: { webdriver: true } }), off]) {
      resetCountPage();
      expect(countPage('/', e, (u) => sent.push(u))).toBe(false);
    }
    expect(sent).toEqual([]);
  });

  it('builds the request from the counter address', () => {
    expect(countUrl(URL, '/tools/csv-to-json')).toBe(`${URL}?p=%2Ftools%2Fcsv-to-json`);
  });
});
