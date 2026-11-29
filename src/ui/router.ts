import { useEffect, useState } from 'react';

/** A tiny History API router; the app has two kinds of pages. */
export type Route = { page: 'home' } | { page: 'tool'; opId: string } | { page: 'not-found' };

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
  const path = pathname.slice(baseNoSlash.length).replace(/\/(index\.html)?$/, '').replace(/\/+$/, '') || '/';
  if (path === '/') return { page: 'home' };
  const tool = /^\/tools\/([a-z0-9-]+\.[a-z0-9-]+)$/.exec(path);
  if (tool) return { page: 'tool', opId: tool[1]! };
  return { page: 'not-found' };
}

export const toolPath = (opId: string) => withBase(`/tools/${opId}`);
export const homePath = () => withBase('/');

export function navigate(path: string): void {
  if (path === window.location.pathname) return;
  window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo(0, 0);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.pathname));
  useEffect(() => {
    const update = () => setRoute(parseRoute(window.location.pathname));
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  return route;
}

/** Intercept same-origin link clicks so navigation stays client-side. Hrefs already include BASE. */
export function onLinkClick(e: React.MouseEvent<HTMLAnchorElement>): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const href = e.currentTarget.getAttribute('href');
  if (!href?.startsWith('/')) return;
  e.preventDefault();
  navigate(href);
}
