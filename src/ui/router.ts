import { useEffect, useState } from 'react';

/** A tiny History API router; the app has two kinds of pages. */
export type Route = { page: 'home' } | { page: 'tool'; opId: string } | { page: 'not-found' };

export function parseRoute(pathname: string): Route {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return { page: 'home' };
  const tool = /^\/tools\/([a-z0-9-]+\.[a-z0-9-]+)$/.exec(path);
  if (tool) return { page: 'tool', opId: tool[1]! };
  return { page: 'not-found' };
}

export const toolPath = (opId: string) => `/tools/${opId}`;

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

/** Intercept same-origin link clicks so navigation stays client-side. */
export function onLinkClick(e: React.MouseEvent<HTMLAnchorElement>): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const href = e.currentTarget.getAttribute('href');
  if (!href?.startsWith('/')) return;
  e.preventDefault();
  navigate(href);
}
