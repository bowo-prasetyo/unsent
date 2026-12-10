import { useEffect, useState } from 'react';
import type { Route } from './router';

/**
 * Page counts (docs/SPEC.md §6.2): how many times each page was shown, and
 * nothing else. When a page is shown, a counting build sends one request
 * to its GoatCounter site whose only content is the page's name, such as
 * "/tools/merge-pdf". It never sends a file, a file name, the address the
 * reader came from, the query string, a cookie or an identifier.
 *
 * Off when:
 * - the build has no counter (GOATCOUNTER_CODE unset: every copy but the
 *   official one, development and the tests);
 * - the browser asks not to be tracked (Global Privacy Control, Do Not Track);
 * - the browser is driven by automation (navigator.webdriver);
 * - the reader turned it off on the Privacy page (kept in this browser).
 */

/** Set at build time (vite.config.ts): the counter's address, or "" for none. */
declare const __COUNTER_URL__: string;
export const COUNTER_URL: string = typeof __COUNTER_URL__ === 'string' ? __COUNTER_URL__ : '';

/** localStorage key for the reader's choice. Prefixed like the rest of Unsent's storage (SPEC §5.3). */
export const COUNT_KEY = 'file-studio-page-counts';

export type CountState =
  /** This copy counts nothing. */
  | 'none'
  /** The browser asks not to be tracked. */
  | 'browser'
  /** Automated browser. */
  | 'automated'
  /** The reader turned it off. */
  | 'off'
  | 'on';

export interface CountEnv {
  url: string;
  nav?: { globalPrivacyControl?: boolean; doNotTrack?: string | null; webdriver?: boolean } | null;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

function browserEnv(): CountEnv {
  let storage: Storage | null = null;
  try {
    storage = globalThis.localStorage ?? null;
  } catch {
    // Storage blocked: counting stays on unless the browser says otherwise, and can't be turned off here.
  }
  return { url: COUNTER_URL, nav: globalThis.navigator as CountEnv['nav'], storage };
}

export function countState(env: CountEnv = browserEnv()): CountState {
  if (!env.url) return 'none';
  const nav = env.nav;
  if (nav?.globalPrivacyControl === true || nav?.doNotTrack === '1') return 'browser';
  if (nav?.webdriver === true) return 'automated';
  try {
    if (env.storage?.getItem(COUNT_KEY) === 'off') return 'off';
  } catch {
    // Unreadable storage: no choice was saved.
  }
  return 'on';
}

/** Turn counting on or off for this browser. Returns false if the choice could not be saved. */
export function setCounting(on: boolean, env: CountEnv = browserEnv()): boolean {
  try {
    if (!env.storage) return false;
    if (on) env.storage.removeItem(COUNT_KEY);
    else env.storage.setItem(COUNT_KEY, 'off');
    return true;
  } catch {
    return false;
  } finally {
    for (const listener of listeners) listener();
  }
}

/**
 * The name a page is counted under: a fixed name per page, never the
 * address as typed (which could hold anything). Unknown addresses all count
 * as "/404".
 */
export function countedPath(route: Route, known: boolean): string {
  switch (route.page) {
    case 'home':
      return '/';
    case 'library':
    case 'licences':
    case 'privacy':
      return `/${route.page}`;
    case 'landing':
      return known ? `/tools/${route.slug}` : '/404';
    case 'tool':
      return known ? `/tools/${route.opId}` : '/404';
    default:
      return '/404';
  }
}

/** The request for one count: the page's name and nothing else. */
export const countUrl = (url: string, path: string): string => `${url}?p=${encodeURIComponent(path)}`;

type Send = (url: string) => void;
const sendRequest: Send = (url) => {
  // No cookies, no referrer (the page address could hold a query string), never cached; the
  // response isn't read. A failure (offline, blocked) is ignored: a count is never worth an error.
  void fetch(url, { mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', keepalive: true }).catch(() => {});
};

let lastCounted: string | null = null;

/** Count one showing of a page, if counting is on. The same page shown twice in a row counts once (re-renders, language changes). */
export function countPage(path: string, env: CountEnv = browserEnv(), send: Send = sendRequest): boolean {
  if (path === lastCounted) return false;
  lastCounted = path;
  if (countState(env) !== 'on') return false;
  send(countUrl(env.url, path));
  return true;
}

/** For tests. */
export function resetCountPage(): void {
  lastCounted = null;
}

const listeners = new Set<() => void>();

/**
 * The counting state, kept current when the reader changes it. null until the page is
 * hydrated, so the pre-rendered HTML and the first render in the browser agree.
 */
export function useCountState(): CountState | null {
  const [state, setState] = useState<CountState | null>(null);
  useEffect(() => {
    const update = () => setState(countState());
    listeners.add(update);
    update();
    return () => {
      listeners.delete(update);
    };
  }, []);
  return state;
}
