// The family's rules for the interface language (src/familyLanguage.js, docs/i18n-family.md §2):
// the same in Plumb, Intact, Unsaid and Unsent, and tested the same way in each.
import { beforeEach, test } from 'vitest'
import assert from 'node:assert/strict'
import {
  LANGUAGE_KEY,
  LANGUAGE_NAMES,
  PSEUDO,
  adoptLanguage,
  addressLanguage,
  bestLanguage,
  onLanguageChanged,
  resolveLanguage,
  saveLanguage,
  savedLanguage,
} from './familyLanguage'

// localStorage, as the four apps share it on their one origin.
const items = new Map<string, string>()
globalThis.localStorage = {
  getItem: (k: string) => items.get(k) ?? null,
  setItem: (k: string, v: string) => void items.set(k, String(v)),
  removeItem: (k: string) => void items.delete(k),
} as Storage
beforeEach(() => items.clear())

const FAMILY = ['en', 'id', 'ja']

test('the key is the one all four apps use', () => {
  assert.equal(LANGUAGE_KEY, 'family.language')
  assert.deepEqual(
    [LANGUAGE_NAMES.en, LANGUAGE_NAMES.id, LANGUAGE_NAMES.ja, LANGUAGE_NAMES[PSEUDO]],
    ['English', 'Bahasa Indonesia', '日本語', 'Pseudo (testing)'],
  )
})

test('first the address, then the family’s choice, then the browser, then English', () => {
  const browser = ['id-ID', 'en']
  assert.equal(resolveLanguage('ja', FAMILY, { browser, search: '?lang=id' }), 'id', 'the address, for this page')
  assert.equal(resolveLanguage('ja', FAMILY, { browser, search: '' }), 'ja', 'the family’s choice')
  assert.equal(resolveLanguage('', FAMILY, { browser, search: '' }), 'id', 'no choice: the browser’s')
  assert.equal(resolveLanguage('', FAMILY, { browser: ['de-DE', 'fr'], search: '' }), 'en', 'else English')
  assert.equal(resolveLanguage('', FAMILY, { browser: [], search: '' }), 'en')
})

test('an address asking for a language this app hasn’t is ignored; a choice of one shows English', () => {
  assert.equal(resolveLanguage('id', FAMILY, { browser: [], search: '?lang=xx' }), 'id')
  assert.equal(resolveLanguage('', FAMILY, { browser: ['ja'], search: '?lang=' }), 'ja')
  assert.equal(resolveLanguage('ja', ['en', 'id'], { browser: ['id'], search: '' }), 'en', 'chosen, but not here yet')
})

test('the same language in another region, or under its old code, is the language', () => {
  assert.equal(bestLanguage(['ja-JP'], FAMILY), 'ja')
  assert.equal(bestLanguage(['in-ID'], FAMILY), 'id', 'Indonesian’s old code')
  assert.equal(bestLanguage(['pt'], ['en', 'pt-BR']), 'pt-BR')
  assert.equal(resolveLanguage('', FAMILY, { browser: [], search: '?lang=ja-JP' }), 'ja')
  assert.equal(resolveLanguage('JA', FAMILY, { browser: [], search: '' }), 'ja')
})

test('the pseudo-language, from the address or the choice, in any build', () => {
  assert.equal(resolveLanguage('', FAMILY, { browser: ['ja'], search: '?lang=en-XA' }), PSEUDO)
  assert.equal(resolveLanguage(PSEUDO, FAMILY, { browser: ['ja'], search: '' }), PSEUDO)
})

test('the address is read from ?lang=', () => {
  assert.equal(addressLanguage('?lang=ja&x=1'), 'ja')
  assert.equal(addressLanguage('?x=1'), '')
  assert.equal(addressLanguage(''), '')
})

test('the choice is saved for the family; nothing saved is not the same as “the browser’s”', () => {
  assert.equal(savedLanguage(), null, 'nobody has chosen')
  saveLanguage('')
  assert.equal(savedLanguage(), '', 'the browser’s, chosen')
  saveLanguage('ja')
  assert.equal(items.get('family.language'), 'ja')
})

test('an app’s earlier setting is adopted once, and never over the family’s choice', () => {
  adoptLanguage('')
  assert.equal(savedLanguage(), null, 'an empty setting is no choice')
  adoptLanguage('id')
  assert.equal(savedLanguage(), 'id')
  adoptLanguage('ja')
  assert.equal(savedLanguage(), 'id', 'the family’s choice stands')
  saveLanguage('')
  adoptLanguage('ja')
  assert.equal(savedLanguage(), '', '“the browser’s” is a choice too')
})

test('storage that can’t be used leaves the browser to decide', () => {
  const saved = globalThis.localStorage
  globalThis.localStorage = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } } as unknown as Storage
  try {
    assert.equal(savedLanguage(), null)
    assert.doesNotThrow(() => saveLanguage('ja'))
  } finally {
    globalThis.localStorage = saved
  }
})

test('a choice made in another tab, of any of the apps, is passed on', () => {
  type Listener = (e: { key: string | null }) => void
  const listeners = new Set<Listener>()
  const g = globalThis as unknown as { addEventListener: unknown; removeEventListener: unknown }
  const had = [g.addEventListener, g.removeEventListener]
  g.addEventListener = (type: string, fn: Listener) => type === 'storage' && listeners.add(fn)
  g.removeEventListener = (_type: string, fn: Listener) => listeners.delete(fn)
  try {
    const heard: string[] = []
    const stop = onLanguageChanged((choice) => heard.push(choice))
    items.set('family.language', 'ja')
    for (const fn of listeners) fn({ key: 'family.language' })
    for (const fn of listeners) fn({ key: 'editor.prefs.v1' })
    items.delete('family.language')
    for (const fn of listeners) fn({ key: null }) // storage cleared
    assert.deepEqual(heard, ['ja', ''])
    stop()
    assert.equal(listeners.size, 0)
  } finally {
    ;[g.addEventListener, g.removeEventListener] = had
  }
})
