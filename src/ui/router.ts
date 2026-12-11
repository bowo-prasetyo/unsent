import { useEffect, useState } from 'react';
import { inLanguage, pageLanguage } from '../i18n/pageLanguages';

/**
 * A tiny History API router.
 * - /library             saved recipes and history (this browser only)
 * - /privacy             what leaves the device (page counts) and the switch to turn them off
 * - /tools/<slug>        landing page (search-optimised, e.g. /tools/csv-to-json)
 * - /tools/<module.verb> operation page; same content as its primary landing, which is canonical
 * - /<lang>/, /<lang>/tools/…  the home page and the tool pages in another language
 *                        (src/i18n/pageLanguages.ts, docs/i18n-family.md §7); the other pages
 *                        have one address in every language
 */
export type Route = { page: 'home' } | { page: 'library' } | { page: 'licences' } | { page: 'privacy' } | { page: 'landing'; slug: string } | { page: 'tool'; opId: string } | { page: 'not-found' };

/**
 * Where the app is served from, always ending in "/". "/" in development,
 * "/unsent/" on GitHub Pages. Set at build time with BASE_PATH.
 */
export const BASE = import.meta.env.BASE_URL;

/** Turn an app path such as "/tools/pdf.merge" into a URL path under BASE. */
export const withBase = (appPath: string, base = BASE): string => base + appPath.replace(/^\/+/, '');

export function parseRoute(pathname: string, base = BASE): Route {
  const baseNoSlash = base.replace(/\/+$/, '');
  if (baseNoSlash && pathname !== baseNoSlash && !pathname.startsWith(`${baseNoSlash}/`)) return { page: 'not-found' };
  let path = pathname.slice(baseNoSlash.length).replace(/\/(index\.html)?$/, '').replace(/\.html$/, '').replace(/\/+$/, '') || '/';
  const folder = pageLanguage(pathname, base);
  if (folder) {
    path = path.slice(folder.length + 1) || '/';
    if (pageLanguage(base + path.slice(1), base)) return { page: 'not-found' }; // one folder, not two
    // Only the pages for search engines have a copy in each language.
    const route = parseRoute(base + path.slice(1), base);
    return route.page === 'home' || route.page === 'landing' || route.page === 'tool' ? route : { page: 'not-found' };
  }
  if (path === '/') return { page: 'home' };
  if (path === '/library') return { page: 'library' };
  // US spelling too, for people who type it.
  if (path === '/licences' || path === '/licenses') return { page: 'licences' };
  if (path === '/privacy') return { page: 'privacy' };
  const tool = /^\/tools\/([a-z0-9-]+\.[a-z0-9-]+)$/.exec(path);
  if (tool) return { page: 'tool', opId: tool[1]! };
  const landing = /^\/tools\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(path);
  if (landing) return { page: 'landing', slug: landing[1]! };
  return { page: 'not-found' };
}

/** The path being rendered at build time, where there is no window (set by entry-prerender.tsx). */
let renderPath = '/';
export function setRenderPath(path: string): void {
  renderPath = path;
}
const currentPath = (): string => (typeof window === 'undefined' ? renderPath : window.location.pathname);

/** The language folder of the page shown ('' for English): links to other pages stay in it. */
export const currentPageLanguage = (): string => pageLanguage(currentPath());

/** An app path in the shown page's language folder, under BASE. */
const inPageLanguage = (appPath: string) => withBase(inLanguage(appPath, currentPageLanguage()));

export const toolPath = (opId: string) => inPageLanguage(`/tools/${opId}`);
export const landingPath = (slug: string) => inPageLanguage(`/tools/${slug}`);
export const homePath = () => inPageLanguage('/');

/** Whether a route's page has a copy in each language (docs/i18n-family.md §7.6). */
export const hasLanguageCopies = (route: Route): boolean => route.page === 'home' || route.page === 'landing' || route.page === 'tool';

/**
 * The address of the page at `pathname` in `lang` (its folder; English, and a language without
 * copies, has none), or null when the page has one address in every language.
 */
export function languageCopyPath(pathname: string, lang: string, base = BASE): string | null {
  const route = parseRoute(pathname, base);
  if (!hasLanguageCopies(route)) return null;
  const appPath = route.page === 'home' ? '/' : `/tools/${route.page === 'landing' ? route.slug : route.page === 'tool' ? route.opId : ''}`;
  return withBase(inLanguage(appPath, lang), base);
}

/**
 * Navigation. Pages change client-side (History API); listeners re-render
 * the route. While a page holds work that leaving would lose (results not
 * yet downloaded, or a run in progress), it sets a leave guard, and every
 * way of leaving within the app asks first, with an in-page dialog
 * (LeaveDialog.tsx): links, navigate(), and the browser's Back and Forward
 * buttons. Closing or reloading the tab is covered by the browser's own
 * "Leave site?" check (beforeunload), which the page sets up itself.
 */
const routeListeners = new Set<() => void>();
/** The path the app is showing. During Back/Forward the address bar has already moved on. */
let shownPath = typeof window === 'undefined' ? '/' : window.location.pathname;

function show() {
  shownPath = window.location.pathname;
  for (const listener of routeListeners) listener();
}

function go(path: string) {
  if (path === window.location.pathname) return;
  window.history.pushState(null, '', path);
  show();
  window.scrollTo(0, 0);
}

/**
 * Moves the same page to another address, its copy in another language: nothing is left, so the
 * work on it stays and nobody is asked; and it replaces the history entry, so Back still goes to
 * the page before.
 */
export function moveAddress(path: string): void {
  if (path === window.location.pathname + window.location.search + window.location.hash) return;
  window.history.replaceState(null, '', path);
  show();
}

export function navigate(path: string): void {
  if (path === window.location.pathname) return;
  const reason = leaveGuard?.();
  if (reason) ask(reason, () => go(path));
  else go(path);
}

/** Set while a Back/Forward the user confirmed is under way, so it isn't stopped again. */
let confirmedHistoryMove = false;
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener('popstate', () => {
    if (confirmedHistoryMove) {
      confirmedHistoryMove = false;
      show();
      return;
    }
    const reason = leaveGuard?.();
    if (!reason || window.location.pathname === shownPath) {
      show();
      return;
    }
    // The browser has already moved to the other entry. Put this page back on top (the page
    // never re-rendered, so nothing is lost) and ask. Going back from the restored entry then
    // reaches where the user was heading, whether they pressed Back or Forward.
    window.history.pushState(null, '', shownPath);
    ask(reason, () => {
      confirmedHistoryMove = true;
      window.history.back();
    });
  });
}

/** `initialPath` is given when pre-rendering, where there is no window. */
export function useRoute(initialPath?: string): Route {
  const [route, setRoute] = useState(() => parseRoute(initialPath ?? window.location.pathname));
  useEffect(() => {
    listen();
    const update = () => setRoute(parseRoute(window.location.pathname));
    routeListeners.add(update);
    update();
    return () => {
      routeListeners.delete(update);
    };
  }, []);
  return route;
}

/** Why leaving would lose work. */
export type LeaveReason = 'running' | 'unsaved';

/** Set by a page while leaving would lose work. Returns a function that removes the guard. */
let leaveGuard: (() => LeaveReason | null) | null = null;
export function setLeaveGuard(guard: () => LeaveReason | null): () => void {
  leaveGuard = guard;
  return () => {
    if (leaveGuard === guard) leaveGuard = null;
  };
}

/** A navigation waiting for the user's answer. */
export interface LeaveRequest {
  reason: LeaveReason;
  leave: () => void;
  stay: () => void;
}

const leaveListeners = new Set<(request: LeaveRequest | null) => void>();

/** Subscribe to navigations that need confirming (null when answered). Returns an unsubscribe function. */
export function onLeaveRequest(listener: (request: LeaveRequest | null) => void): () => void {
  leaveListeners.add(listener);
  return () => {
    leaveListeners.delete(listener);
  };
}

function ask(reason: LeaveReason, proceed: () => void) {
  // Nothing on the page can ask (not expected): don't trap the user.
  if (leaveListeners.size === 0) return proceed();
  let answered = false;
  const answer = (leave: boolean) => {
    if (answered) return;
    answered = true;
    for (const listener of leaveListeners) listener(null);
    if (leave) {
      leaveGuard = null; // The page is being left; its guard goes with it.
      proceed();
    }
  };
  const request: LeaveRequest = { reason, leave: () => answer(true), stay: () => answer(false) };
  for (const listener of leaveListeners) listener(request);
}

/** Intercept same-origin link clicks so navigation stays client-side. Hrefs already include BASE. */
export function onLinkClick(e: React.MouseEvent<HTMLAnchorElement>): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const href = e.currentTarget.getAttribute('href');
  if (!href?.startsWith('/')) return;
  e.preventDefault();
  navigate(href);
}
