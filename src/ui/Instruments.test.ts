import { describe, expect, it } from 'vitest';
import { PSEUDO, SOURCE, languages } from '../i18n/i18n';
import { INSTRUMENTS_URL, instrumentsUrl } from './Instruments';

describe('the link to Instruments', () => {
  it('opens the page in the reader\'s language, where Instruments is written in it', () => {
    expect(instrumentsUrl(SOURCE)).toBe('https://bowo-prasetyo.github.io/projects/');
    expect(instrumentsUrl('id')).toBe('https://bowo-prasetyo.github.io/projects/id/');
    expect(instrumentsUrl('ja')).toBe('https://bowo-prasetyo.github.io/projects/ja/');
  });

  it('opens the English page for any other language', () => {
    expect(instrumentsUrl(PSEUDO)).toBe(INSTRUMENTS_URL);
    expect(instrumentsUrl('de')).toBe(INSTRUMENTS_URL);
    expect(instrumentsUrl('constructor')).toBe(INSTRUMENTS_URL);
  });

  it('is a plain address, with no tracking or query parameters, in every language', () => {
    for (const lang of [...languages(), 'id', 'ja', PSEUDO]) {
      const url = new URL(instrumentsUrl(lang));
      expect(url.search + url.hash, lang).toBe('');
    }
  });
});
