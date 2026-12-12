/**
 * Instruments, the page that lists all of Bowo Prasetyo's apps, this family and the others. The
 * footer links to it below the family. Always the real address, wherever Unsent is hosted; plain,
 * with no tracking or query parameters. The page has an Indonesian and a Japanese version, so the
 * link opens it in the reader's language; any other language, the pseudo-language included, gets
 * the English page. The dial is Instruments' mark, in one colour, hidden from screen readers: the
 * link's text names it.
 */
import { useLanguage, useT } from '../i18n/i18n';

export const INSTRUMENTS_URL = 'https://bowo-prasetyo.github.io/projects/';

/** Where Instruments is in each language it is written in: a folder under its English address. */
const INSTRUMENTS_FOLDER: Readonly<Record<string, string>> = { id: 'id/', ja: 'ja/' };

/** Instruments, in the given interface language. */
export function instrumentsUrl(lang: string): string {
  return INSTRUMENTS_URL + (Object.hasOwn(INSTRUMENTS_FOLDER, lang) ? INSTRUMENTS_FOLDER[lang] : '');
}

export function InstrumentsLink() {
  const t = useT();
  const lang = useLanguage();
  return (
    <a className="instruments" href={instrumentsUrl(lang)}>
      <svg className="instruments-mark" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M12 12 17 6.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        <circle cx="12" cy="12" r="2" fill="currentColor" />
      </svg>
      {t('footer.instruments', { name: 'Instruments' })}
    </a>
  );
}
