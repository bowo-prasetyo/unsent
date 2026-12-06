/**
 * Instruments, the page that lists all of Bowo Prasetyo's apps, this family and the others. The
 * footer links to it below the family. Always the real address, wherever Unsent is hosted; plain,
 * with no tracking or language parameters (the page is in English only). The dial is Instruments'
 * mark, in one colour, hidden from screen readers: the link's text names it.
 */
import { useT } from '../i18n/i18n';

export const INSTRUMENTS_URL = 'https://bowo-prasetyo.github.io/projects/';

export function InstrumentsLink() {
  const t = useT();
  return (
    <a className="instruments" href={INSTRUMENTS_URL}>
      <svg className="instruments-mark" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M12 12 17 6.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        <circle cx="12" cy="12" r="2" fill="currentColor" />
      </svg>
      {t('footer.instruments', { name: 'Instruments' })}
    </a>
  );
}
