import { useEffect, useState } from 'react';

/**
 * A tiny History API router.
 * - /library             saved recipes and history (this browser only)
 * - /tools/<slug>        landing page (search-optimised, e.g. /tools/csv-to-json)
 * - /tools/<module.verb> operation page; same content as its primary landing, which is canonical
 */
export type Route = { page: 'home' } | { page: 'library' } | { page: 'landing'; slug: string } | { page: 'tool'; opId: string } | { page: 'not-found' };

/**
 * Where the app is served from, always ending in "/". "/" in development,
 * "/files/" on GitHub Pages. Set at build time with BASE_PATH.
 */
export const BASE = import.meta.env.BASE_URL;

/** Turn an app path such as "/tools/pdf.merge" into a URL path under BASE. */
export const withBase = (appPath: string, base = BASE): string => base + appPath.replace(/^\/+/, '');

export function parseRoute(pathname: string, base = BASE): Route {
  const baseNoSlash = base.replace(/\/+$/, '');
  if (baseNoSlash && pathname !== baseNoSlash && !pathname.startsWith(`${baseNoSlash}/`)) return { page: 'not-found' };
  const path = pathname.slice(baseNoSlash.length).replace(/\/(index\.html)?$/, '').replace(/\.html$/, '').replace(/\/+$/, '') || '/';
  if (path === '/') return { page: 'home' };
  if (path === '/library') return { page: 'library' };
  const tool = /^\/tools\/([a-z0-9-]+\.[a-z0-9-]+)$/.exec(path);
  if (tool) return { page: 'tool', opId: tool[1]! };
  const landing = /^\/tools\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(path);
  if (landing) return { page: 'landing', slug: landing[1]! };
  return { page: 'not-found' };
}

export const toolPath = (opId: string) => withBase(`/tools/${opId}`);
export const landingPath = (slug: string) => withBase(`/tools/${slug}`);
export const homePath = () => withBase('/');

export function navigate(path: string): void {
  if (path === window.location.pathname) return;
  window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo(0, 0);
}

/** `initialPath` is given when pre-rendering, where there is no window. */
export function useRoute(initialPath?: string): Route {
  const [route, setRoute] = useState(() => parseRoute(initialPath ?? window.location.pathname));
  useEffect(() => {
    const update = () => setRoute(parseRoute(window.location.pathname));
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  return route;
}

/**
 * Set while leaving the page would lose work (results not yet downloaded, or a
 * run in progress). Links then navigate the ordinary way instead of
 * client-side, so the browser's own "Leave site?" check (beforeunload) gets to
 * ask. Returns a function that removes the guard.
 */
let leaveGuard: (() => boolean) | null = null;
export function setLeaveGuard(guard: () => boolean): () => void {
  leaveGuard = guard;
  return () => {
    if (leaveGuard === guard) leaveGuard = null;
  };
}

/** Intercept same-origin link clicks so navigation stays client-side. Hrefs already include BASE. */
export function onLinkClick(e: React.MouseEvent<HTMLAnchorElement>): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (leaveGuard?.()) return;
  const href = e.currentTarget.getAttribute('href');
  if (!href?.startsWith('/')) return;
  e.preventDefault();
  navigate(href);
}
