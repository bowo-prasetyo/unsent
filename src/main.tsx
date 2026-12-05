import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { App } from './ui/App';
import './ui/styles.css';
import { registerCatalogs } from './i18n/i18n';

// Translations other than English (built in) load when chosen (docs/i18n-family.md §4): the
// interface's (locales/<lang>.json) with the tools' (locales/tools/<lang>.json, whose English is
// in the code). Their top-level keys differ (i18n.test.ts), so the two are put side by side.
type Catalog = { default: Record<string, never> };
const langOf = (path: string) => path.match(/([^/]+)\.json$/)![1]!;
const toolCatalogs = Object.fromEntries(
  Object.entries(import.meta.glob<Catalog>(['./locales/tools/*.json', '!./locales/tools/en.json'])).map(([path, load]) => [langOf(path), load]),
);
registerCatalogs(
  Object.fromEntries(
    Object.entries(import.meta.glob<Catalog>(['./locales/*.json', '!./locales/en.json'])).map(([path, load]) => [
      langOf(path),
      async () => {
        const [ui, tools] = await Promise.all([load(), toolCatalogs[langOf(path)]?.()]);
        return { ...tools?.default, ...ui.default };
      },
    ]),
  ),
);

const root = document.getElementById('root')!;
const app = (
  <StrictMode>
    <App />
  </StrictMode>
);

// Pre-rendered pages are hydrated. When the HTML belongs to another route
// (the offline fallback serves the home page for every URL), render afresh.
if (root.dataset.route === window.location.pathname) {
  hydrateRoot(root, app);
} else {
  root.replaceChildren();
  createRoot(root).render(app);
}

// Precache the app for offline use. Production only: in dev it would cache stale modules.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      /* Offline support is a convenience; the app works without it. */
    });
  });
}
