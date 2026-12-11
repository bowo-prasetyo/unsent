import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { App } from './ui/App';
import './ui/styles.css';
import { loadPageLanguage, registerCatalogs } from './i18n/i18n';
import { pageLanguage } from './i18n/pageLanguages';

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

// A page in a language folder (/unsent/ja/tools/merge-pdf) was pre-rendered in that language, so
// its messages are loaded before it hydrates (docs/i18n-family.md §7). Offline, the cached home
// page stands in for it and is rendered afresh, in the same language.
const folder = pageLanguage(window.location.pathname);
if (folder) await loadPageLanguage(folder);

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
// A page in a language folder may have finished loading while its language did.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const register = () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      /* Offline support is a convenience; the app works without it. */
    });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register);
}
