import { useEffect, useMemo, useRef } from 'react';
import { LANDINGS, landingBySlug, marketplaceLandings, popularLandings, primaryLanding, type Landing } from '../landing/landings';
import { INTACT_URL, PLUMB_URL, UNSAID_PAGES, UNSAID_URL, unsaidPage } from '../landing/sister';
import { MODULES } from '../modules';
import { pageMeta, landingFor, SITE_NAME } from './meta';
import { currentPageLanguage, homePath, landingPath, onLinkClick, toolPath, useRoute, withBase, type Route } from './router';
import { registry } from './runtime';
import { LeaveDialog } from './LeaveDialog';
import { LibraryPage } from './LibraryPage';
import { LicencesPage, SOURCE_URL } from './LicencesPage';
import { PrivacyPage } from './PrivacyPage';
import { countedPath, countPage } from './pageCount';
import { Logo } from './Logo';
import { Workspace } from './Workspace';
import { followAddress, startLanguage, useLanguage, useT } from '../i18n/i18n';
import { tm } from '../i18n/messages';
import { landingFaq, landingHighlight, landingText, moduleTitle, opTitle, sisterLinkText } from '../i18n/opText';
import { LanguageMenu } from './LanguageMenu';
import { InstrumentsLink } from './Instruments';
import { T } from './T';

/** `path` is passed when pre-rendering at build time; in the browser the URL decides. */
export function App({ path }: { path?: string }) {
  const t = useT();
  const route = useRoute(path);
  const lang = useLanguage();
  const landing = landingFor(route);

  // The page is pre-rendered in English; once hydrated (marked for tests and tools that need to
  // know), it turns to the reader's language, by the family's rules (see src/i18n/i18n.ts).
  useEffect(() => {
    document.documentElement.dataset.ready = 'true';
    void startLanguage();
  }, []);

  // Moving to a page in another language folder (/unsent/ja/…) and back turns the interface to
  // that page's language (docs/i18n-family.md §7.5).
  const folder = currentPageLanguage();
  const firstFolder = useRef(folder);
  useEffect(() => {
    if (folder === firstFolder.current) return;
    firstFolder.current = folder;
    void followAddress();
  }, [folder]);

  // Keep the head in sync during client-side navigation (pre-rendered pages already have it).
  useEffect(() => {
    const meta = pageMeta(route, '', folder);
    document.title = meta.title;
    document.querySelector('meta[name="description"]')?.setAttribute('content', meta.description);
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (canonical && meta.canonicalPath) {
      canonical.href = new URL(withBase(meta.canonicalPath), canonical.href).href;
    }
  }, [route, lang, folder]);

  // Count the page shown, by its fixed name, if this build counts and the reader allows it (pageCount.ts).
  useEffect(() => {
    countPage(countedPath(route, Boolean(landing)));
  }, [route, landing]);

  return (
    <>
      <header className="site-header">
        <div className="brand-lockup">
          <a href={homePath()} className="brand" onClick={onLinkClick}>
            <Logo />
          </a>
          <span className="tagline">{t('app.tagline')}</span>
        </div>
        <nav className="site-nav" aria-label={t('nav.label')}>
          <a href={withBase('/library')} onClick={onLinkClick} aria-current={route.page === 'library' ? 'page' : undefined}>
            {t('nav.library')}
          </a>
          <span className="badge" title={t('nav.onDeviceTitle')}>
            {t('nav.onDevice')}
          </span>
        </nav>
      </header>
      <main className="container">
        {route.page === 'home' && <Home />}
        {route.page === 'library' && <LibraryPage />}
        {route.page === 'licences' && <LicencesPage />}
        {route.page === 'privacy' && <PrivacyPage />}
        {landing && <LandingPage landing={landing} />}
        {!landing && route.page !== 'home' && route.page !== 'library' && route.page !== 'licences' && route.page !== 'privacy' && <NotFound route={route} />}
      </main>
      <footer className="site-footer container">
        <p className="muted small">{t('footer.private', { app: SITE_NAME })}</p>
        <p className="muted small footer-links">
          <T
            k="footer.family"
            p={{
              source: (
                <a href={SOURCE_URL} rel="noopener">
                  {t('footer.source')}
                </a>
              ),
              licences: (
                <a href={withBase('/licences')} onClick={onLinkClick} aria-current={route.page === 'licences' ? 'page' : undefined}>
                  {t('footer.licences')}
                </a>
              ),
              privacy: (
                <a href={withBase('/privacy')} onClick={onLinkClick} aria-current={route.page === 'privacy' ? 'page' : undefined}>
                  {t('footer.privacy')}
                </a>
              ),
              unsaid: <a href={UNSAID_URL}>Unsaid</a>,
              intact: <a href={INTACT_URL}>Intact</a>,
              plumb: <a href={PLUMB_URL}>Plumb</a>,
            }}
          />
        </p>
        <p className="muted small">
          <InstrumentsLink />
        </p>
        <LanguageMenu />
      </footer>
      <LeaveDialog />
    </>
  );
}

function Home() {
  useLanguage();
  return (
    <>
      <section className="hero">
        <h1>
          {tm('home.title', 'Every file task.')} <span className="hero-accent">{tm('home.titleAccent', 'Nothing sent.')}</span>
        </h1>
        <p className="lead">{tm('home.lead', 'Drop any files to see what you can do: PDFs, images, ZIPs, Excel/CSV/JSON/XML/YAML and more. Process one file or hundreds, chain steps into reusable workflows, and download the results. Your files stay on your device, always.')}</p>
      </section>
      <Workspace />
      <ToolDirectory />
    </>
  );
}

function LandingPage({ landing }: { landing: Landing }) {
  const tool = registry.require(landing.opId);
  const module = MODULES.find((m) => m.id === tool.module);
  const related = landing.related.map(landingBySlug).filter((l): l is Landing => l !== undefined);
  useLanguage();
  const inputLabel = landingText(landing, 'inputLabel');
  return (
    <>
      <nav className="breadcrumb" aria-label={tm('landing.breadcrumb', 'Breadcrumb')}>
        <a href={homePath()} onClick={onLinkClick}>{tm('landing.allTools', 'All tools')}</a> <span aria-hidden="true">/</span> {module && moduleTitle(module)}
      </nav>
      <section className="hero hero-tool">
        <h1>{landingText(landing, 'title')}</h1>
        <p className="lead">{landingText(landing, 'description')}</p>
      </section>
      <Workspace tool={tool} preset={landing.params} inputLabel={inputLabel} accept={landing.accept} />

      <div className="landing-info">
        {landing.highlights.length > 0 && (
          <section aria-labelledby="highlights-heading">
            <h2 id="highlights-heading">{tm('landing.whatYouGet', 'What you get')}</h2>
            <ul className="checklist">
              {landing.highlights.map((h, i) => (
                <li key={h}>{landingHighlight(landing, i)}</li>
              ))}
            </ul>
          </section>
        )}
        <section aria-labelledby="how-heading">
          <h2 id="how-heading">{tm('landing.howItWorks', 'How it works')}</h2>
          <ol className="how">
            <li>{tm('landing.how.drop', 'Drop your {{files}} above, or choose them from your device.', { files: inputLabel })}</li>
            <li>{landing.params ? tm('landing.how.checkPreset', 'Check the settings; the essentials are already set for you.') : tm('landing.how.check', 'Check the settings.')}</li>
            <li>{tm('landing.how.process', 'Press Process and download the result, or all results as one ZIP.')}</li>
          </ol>
          <p className="muted small">{tm('landing.howPrivate', 'Everything happens in this browser tab. Your files are never uploaded.')}</p>
        </section>
      </div>

      <UnsaidLinkNote slug={landing.slug} />

      <section className="faq" aria-labelledby="faq-heading">
        <h2 id="faq-heading">{tm('landing.questions', 'Questions')}</h2>
        {landing.faq.map((item, i) => {
          const f = landingFaq(landing, i);
          return (
            <div key={item.q} className="faq-item">
              <h3>{f.q}</h3>
              <p>{f.a}</p>
            </div>
          );
        })}
      </section>

      {related.length > 0 && (
        <section className="related" aria-labelledby="related-heading">
          <h2 id="related-heading">{tm('landing.related', 'Related tools')}</h2>
          <ul className="related-list">
            {related.map((r) => (
              <li key={r.slug}>
                <a href={landingPath(r.slug)} onClick={onLinkClick}>
                  {landingText(r, 'title')}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ToolDirectory current={landing.slug} />
    </>
  );
}

/** Links to every tool. Also the site's internal linking for search engines. */
function ToolDirectory({ current }: { current?: string }) {
  const popular = useMemo(() => popularLandings(), []);
  const shops = useMemo(() => marketplaceLandings(), []);
  const lang = useLanguage();
  const link = (slug: string, title: string) => (
    <a href={landingPath(slug)} onClick={onLinkClick} aria-current={slug === current ? 'page' : undefined}>
      {title}
    </a>
  );
  return (
    <section className="directory" aria-labelledby="directory-heading">
      <h2 id="directory-heading">{current ? tm('directory.more', 'More tools') : tm('directory.all', 'All tools')}</h2>
      <div className="directory-grid">
        {MODULES.map((m) => (
          <div key={m.id}>
            <h3>{moduleTitle(m)}</h3>
            <ul>
              {registry
                .list()
                .filter((op) => op.module === m.id)
                .map((op) => {
                  const primary = primaryLanding(op.id);
                  return (
                    <li key={op.id}>
                      {primary ? link(primary.slug, opTitle(op)) : <a href={toolPath(op.id)} onClick={onLinkClick}>{opTitle(op)}</a>}
                    </li>
                  );
                })}
            </ul>
          </div>
        ))}
      </div>
      <h3 className="directory-subheading">{tm('directory.popular', 'Popular conversions')}</h3>
      <ul className="popular-list">
        {popular.map((l) => (
          <li key={l.slug}>{link(l.slug, lang === 'en' ? l.title.replace(/ (converter|calculator)$/, '') : landingText(l, 'title'))}</li>
        ))}
      </ul>
      <h3 className="directory-subheading">{tm('directory.shops', 'Photos for online shops')}</h3>
      <ul className="popular-list">
        {shops.map((l) => (
          <li key={l.slug}>{link(l.slug, landingText(l, 'title'))}</li>
        ))}
      </ul>
    </section>
  );
}

function NotFound({ route }: { route: Route }) {
  const t = useT();
  // Suggest a close match for mistyped slugs, e.g. /tools/csv-json.
  const guess =
    route.page === 'landing' ? LANDINGS.find((l) => l.slug.replace(/-to-/, '-') === route.slug || l.slug.startsWith(route.slug)) : undefined;
  return (
    <section className="hero">
      <h1>{t('notFound.title')}</h1>
      {guess && (
        <p>
          <T
            k="notFound.didYouMean"
            p={{
              page: (
                <a href={landingPath(guess.slug)} onClick={onLinkClick}>
                  {landingText(guess, 'title')}
                </a>
              ),
            }}
          />
        </p>
      )}
      <p>
        <a href={homePath()} onClick={onLinkClick}>
          {t('notFound.allTools')}
        </a>
      </p>
    </section>
  );
}

/** "Pasted text, not a file?" and a link to the matching page in Unsaid, the sister app for text, when there is one. */
function UnsaidLinkNote({ slug }: { slug: string }) {
  useLanguage();
  const page = UNSAID_PAGES[slug];
  if (!page) return null;
  const words = sisterLinkText(slug, page);
  return (
    <aside className="sister" aria-label={tm('sister.label', 'For pasted text')}>
      <p>
        <strong>{tm('sister.question', 'Pasted text, not a file?')}</strong>{' '}
        <T
          text={tm('sister.note', '{{link}} {{does}}, and never sends it anywhere either. Unsaid is the sister app for text.', { does: words.does })}
          p={{ link: <a href={unsaidPage(page.slug)}>{tm('sister.link', 'Unsaid’s {{title}}', { title: words.title })}</a> }}
        />
      </p>
    </aside>
  );
}
