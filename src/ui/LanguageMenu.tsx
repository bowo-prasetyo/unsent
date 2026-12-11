import { useEffect, useState } from 'react';
import { bestLanguage, chooseLanguage, languageChoice, languageChoices, languageFor, languageName, useT } from '../i18n/i18n';
import { currentPageLanguage, languageCopyPath, moveAddress } from './router';

/**
 * The interface language, chosen for the whole family (docs/i18n-family.md §2): Plumb, Intact and
 * Unsaid follow a language chosen here, as this follows one chosen in them. Shown only once there
 * is a language to choose besides English (the pseudo-language counts in development, or once
 * chosen); and only after hydration, as the pre-rendered page has none.
 *
 * On a page with a copy in each language (the home page and the tool pages), choosing a language
 * goes to that language's copy (docs/i18n-family.md §7.5), as the page's folder decides its
 * language; elsewhere the page turns to it where it is.
 */
export function LanguageMenu() {
  const t = useT();
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  if (!hydrated || languageChoices().length < 2) return null;
  const browser = languageName(bestLanguage(navigator.languages ?? []));
  return (
    <label className="language-menu">
      {t('footer.language')}{' '}
      <select
        value={currentPageLanguage() || languageChoice()}
        onChange={(e) => choose(e.target.value)}
      >
        <option value="">{t('footer.languageAuto', { language: browser })}</option>
        {languageChoices().map((code) => (
          <option key={code} value={code} lang={code}>
            {languageName(code)}
          </option>
        ))}
      </select>
    </label>
  );
}

function choose(code: string): void {
  const copy = languageCopyPath(window.location.pathname, languageFor(code));
  // The same page, in the other language: what is on it stays (router.ts, moveAddress).
  if (copy && copy !== window.location.pathname) moveAddress(copy + window.location.search + window.location.hash);
  // Saved for the whole family as always; the page's folder, if any, then decides its language.
  void chooseLanguage(code);
}
