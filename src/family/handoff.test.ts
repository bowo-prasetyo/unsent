import { afterEach, describe, expect, it, vi } from 'vitest';
import { FAMILY_ORIGIN, canHandOff, familyUrl, handOff, receiveFile, takeReceiveToken } from './handoff';

/** A page of the family: its address, history and window.open, which records the tabs it would open. */
function onPage(href: string, { blockTabs = false } = {}) {
  const url = new URL(href);
  const opened: string[] = [];
  const loc = { origin: url.origin, pathname: url.pathname, search: url.search, hash: url.hash };
  vi.stubGlobal('location', loc);
  vi.stubGlobal('history', { state: null, replaceState: (_s: unknown, _t: string, to: string) => Object.assign(loc, { hash: '', pathname: to }) });
  vi.stubGlobal('window', { open: (to: string) => (opened.push(to), blockTabs ? null : {}) });
  return { opened, loc };
}

afterEach(() => vi.unstubAllGlobals());

describe('handing a file to another app of the family', () => {
  it('lives on the family’s origin, at each app’s path', () => {
    expect(FAMILY_ORIGIN).toBe('https://bowo-prasetyo.github.io');
    expect(familyUrl('unsaid', 'csv-viewer')).toBe('https://bowo-prasetyo.github.io/unsaid/csv-viewer');
    expect(familyUrl('intact')).toBe('https://bowo-prasetyo.github.io/intact/');
    expect(familyUrl('plumb')).toBe('https://bowo-prasetyo.github.io/plumb/');
  });

  it('is offered only on the family’s origin', () => {
    onPage('https://bowo-prasetyo.github.io/unsent/');
    expect(canHandOff()).toBe(true);
    onPage('https://example.org/unsent/');
    expect(canHandOff()).toBe(false);
    expect(handOff('unsaid', new File(['a'], 'a.csv'))).toBe('unsupported');
  });

  it('opens the app with a one-time token and answers its tab with the file, once', async () => {
    const { opened } = onPage('https://bowo-prasetyo.github.io/unsent/');
    expect(handOff('unsaid', new File(['id,name\n1,Ada'], 'people.csv', { type: 'text/csv' }), 'csv-viewer')).toBe('opened');
    expect(opened).toHaveLength(1);
    const m = /^https:\/\/bowo-prasetyo\.github\.io\/unsaid\/csv-viewer#receive=([\w-]+)$/.exec(opened[0]!);
    expect(m).not.toBeNull();

    // The new tab, at that address: it takes the token out of its address and asks for the file.
    const tab = onPage(opened[0]!);
    const token = takeReceiveToken();
    expect(token).toBe(m![1]);
    expect(tab.loc.hash).toBe('');
    const file = await receiveFile('unsaid', token!);
    expect(file?.name).toBe('people.csv');
    expect(await file?.text()).toBe('id,name\n1,Ada');
    // Asked again (a second tab with the same address), it is gone.
    expect(await receiveFile('unsaid', token!, 300)).toBeNull();
  });

  it('opens Intact and Plumb at their hash routes', () => {
    const { opened } = onPage('https://bowo-prasetyo.github.io/unsent/');
    handOff('intact', new File(['PK'], 'letter.docx'));
    handOff('plumb', new File(['a,b'], 'people.csv'));
    expect(opened[0]).toMatch(/^https:\/\/bowo-prasetyo\.github\.io\/intact\/#\/\?receive=[\w-]+$/);
    expect(opened[1]).toMatch(/^https:\/\/bowo-prasetyo\.github\.io\/plumb\/#\/\?receive=[\w-]+$/);
  });

  it('says when the browser blocked the new tab, and keeps nothing', async () => {
    const { opened } = onPage('https://bowo-prasetyo.github.io/unsent/', { blockTabs: true });
    expect(handOff('unsaid', new File(['x'], 'x.json'), 'json-formatter')).toBe('blocked');
    const token = /receive=([\w-]+)/.exec(opened[0]!)![1]!;
    expect(await receiveFile('unsaid', token, 300)).toBeNull();
  });

  it('ignores addresses that are not a handoff', () => {
    onPage('https://bowo-prasetyo.github.io/unsaid/workflow#w=abc');
    expect(takeReceiveToken()).toBeNull();
    onPage('https://bowo-prasetyo.github.io/unsaid/#receive=<script>');
    expect(takeReceiveToken()).toBeNull();
  });
});
