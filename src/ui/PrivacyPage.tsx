import { useLanguage } from '../i18n/i18n';
import { tm } from '../i18n/messages';
import { SOURCE_URL } from './LicencesPage';
import { COUNTER_URL, setCounting, useCountState, type CountState } from './pageCount';
import { homePath, onLinkClick, withBase } from './router';
import { T } from './T';

/** The counter's host, e.g. "unsent.goatcounter.com", or "" when this copy counts nothing. */
const COUNTER_HOST = COUNTER_URL ? new URL(COUNTER_URL).host : '';
/** The counter's public dashboard: its site's address (docs/SPEC.md §6.2 requires it to be viewable by anyone). */
const DASHBOARD_URL = COUNTER_URL ? new URL('/', COUNTER_URL).href : '';

/**
 * What leaves the device, and the switch for the only thing that does: page
 * counts (src/ui/pageCount.ts, docs/SPEC.md §6.2).
 */
export function PrivacyPage() {
  useLanguage();
  const state = useCountState();
  return (
    <>
      <nav className="breadcrumb" aria-label={tm('landing.breadcrumb', 'Breadcrumb')}>
        <a href={homePath()} onClick={onLinkClick}>{tm('landing.allTools', 'All tools')}</a> <span aria-hidden="true">/</span> {tm('privacy.title', 'Privacy')}
      </nav>
      <section className="hero hero-tool">
        <h1>{tm('privacy.title', 'Privacy')}</h1>
        <p className="lead">{tm('privacy.lead', 'Your files never leave your device. Unsent opens and processes them in this browser tab, and sends nothing you add, or anything made from it, to any server.')}</p>
      </section>

      <div className="legal">
        <section className="panel" aria-labelledby="counts-heading">
          <h2 id="counts-heading">{tm('privacy.counts.title', 'Page counts')}</h2>
          {COUNTER_HOST ? (
            <>
              <p>
                <T
                  text={tm('privacy.counts.what', 'To learn which tools people use, Unsent counts how often each page is shown. When a page opens, this browser sends one request to {{host}} (GoatCounter) whose only content is the page’s name, such as {{example}}.')}
                  p={{ host: <code translate="no">{COUNTER_HOST}</code>, example: <code translate="no">/tools/merge-pdf</code> }}
                />
              </p>
              <p>{tm('privacy.counts.not', 'It never sends your files, their names, the page you came from, a cookie or anything that could tell you apart from anyone else. Like any website, GoatCounter receives the request from your internet address and browser; Unsent’s GoatCounter site is set to keep only the number of times each page was shown.')}</p>
              <p>
                <T
                  text={tm('privacy.counts.dashboard', 'The counts are public: see them on {{dashboard}}.')}
                  p={{
                    dashboard: (
                      <a href={DASHBOARD_URL} rel="noopener" translate="no" data-testid="counts-dashboard">
                        {tm('privacy.counts.dashboardLink', 'Unsent’s GoatCounter dashboard')}
                      </a>
                    ),
                  }}
                />
              </p>
              <p>{tm('privacy.counts.skipped', 'Nothing is counted when your browser asks sites not to track you (Global Privacy Control or Do Not Track), or when you turn counting off below.')}</p>
              <CountSwitch state={state} />
            </>
          ) : (
            <p data-testid="counts-none">{tm('privacy.counts.none', 'This copy of Unsent counts nothing: it sends no request to any other site.')}</p>
          )}
        </section>

        <section className="panel" aria-labelledby="stored-heading">
          <h2 id="stored-heading">{tm('privacy.stored.title', 'Kept in this browser')}</h2>
          <p>
            <T
              text={tm('privacy.stored.text', 'Saved workflows, recent runs and settings ({{library}}), your language, and your choice about page counts are kept in this browser only. Long batches keep their results in the browser’s storage until you leave, then they are deleted.')}
              p={{
                library: (
                  <a href={withBase('/library')} onClick={onLinkClick}>
                    {tm('privacy.stored.library', 'Library')}
                  </a>
                ),
              }}
            />
          </p>
        </section>

        <section className="panel" aria-labelledby="check-heading">
          <h2 id="check-heading">{tm('privacy.check.title', 'Check it yourself')}</h2>
          <p>
            {COUNTER_HOST ? (
              <T
                text={tm('privacy.check.counter', 'The page’s security policy lets it contact only its own site and {{host}}, so even a faulty library could not send a file anywhere else.')}
                p={{ host: <code translate="no">{COUNTER_HOST}</code> }}
              />
            ) : (
              tm('privacy.check.policy', 'The page’s security policy lets it contact only its own site, so even a faulty library could not send a file anywhere else.')
            )}{' '}
            <T
              text={tm('privacy.check.text', 'Your browser’s developer tools (the Network tab) show every request it makes, and the {{source}} is open.')}
              p={{
                source: (
                  <a href={SOURCE_URL} rel="noopener">
                    {tm('privacy.check.source', 'source code')}
                  </a>
                ),
              }}
            />
          </p>
        </section>
      </div>
    </>
  );
}

function CountSwitch({ state }: { state: CountState | null }) {
  if (state === null || state === 'none') return null;
  if (state === 'browser') {
    return (
      <p className="notice notice-ok" role="status" data-testid="counts-state">
        {tm('privacy.counts.browserOff', 'Your browser asks sites not to track you, so this browser’s visits are not counted.')}
      </p>
    );
  }
  if (state === 'automated') {
    return (
      <p className="notice" role="status" data-testid="counts-state">
        {tm('privacy.counts.automated', 'This browser is run by automation, so its visits are not counted.')}
      </p>
    );
  }
  return (
    <div className="field field-checkbox">
      <label htmlFor="count-visits">
        <input id="count-visits" type="checkbox" checked={state === 'on'} onChange={(e) => setCounting(e.target.checked)} data-testid="counts-switch" />
        {tm('privacy.counts.switch', 'Count my visits to pages')}
      </label>
      <p className="muted small">{tm('privacy.counts.switchHelp', 'Your choice is kept in this browser only.')}</p>
    </div>
  );
}
