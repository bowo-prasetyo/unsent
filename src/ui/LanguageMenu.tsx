import { useEffect, useState } from 'react';
import { bestLanguage, chooseLanguage, languageChoice, languageChoices, languageName, useT } from '../i18n/i18n';

/**
 * The interface language, chosen for the whole family (docs/i18n-family.md §2): Plumb, Intact and
 * Unsaid follow a language chosen here, as this follows one chosen in them. Shown only once there
 * is a language to choose besides English (the pseudo-language counts in development, or once
 * chosen); and only after hydration, as the pre-rendered page has none.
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
        value={languageChoice()}
        onChange={(e) => void chooseLanguage(e.target.value)}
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
