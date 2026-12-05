// The English of every message written where it is used (see tm in messages.ts and opText.ts), as
// the catalog src/locales/tools/en.json that translators work from: what the operation definitions,
// modules and landing pages say, words in data files, and every tm('key', 'English') and
// tmn('key', 'one', 'other', n) in the code. scripts/make-messages.mjs writes the file;
// i18n.test.ts fails while it is out of date.
import type { OperationDef } from '../core/types';
import type { Landing } from '../landing/landings';
import { optionKey } from './opText';

type Messages = { [key: string]: string | Messages };

function put(into: Messages, key: string, english: string, where: string) {
  const parts = key.split('.');
  let node = into;
  for (const part of parts.slice(0, -1)) {
    const next = node[part];
    if (typeof next === 'string') throw new Error(`${where}: ${key} is inside the message ${part}`);
    node = (node[part] ??= {}) as Messages;
  }
  const last = parts[parts.length - 1]!;
  const was = node[last];
  if (typeof was === 'object') throw new Error(`${where}: ${key} has messages inside it`);
  if (was !== undefined && was !== english) throw new Error(`${where}: ${key} is “${was}” elsewhere and “${english}” here`);
  node[last] = english;
}

/** The string literals of a call's arguments, from `src` at `at` (just after the "("): [values], or null when one isn't a plain literal. */
function literals(src: string, at: number, count: number): string[] | null {
  const out: string[] = [];
  let i = at;
  while (out.length < count) {
    while (/\s/.test(src[i]!)) i++;
    const q = src[i];
    if (q !== "'" && q !== '"' && q !== '`') return null;
    let s = '';
    for (i++; src[i] !== q; i++) {
      if (src[i] === '\\') {
        i++;
        const c = src[i]!;
        s += c === 'n' ? '\n' : c === 't' ? '\t' : c === 'u' ? String.fromCharCode(parseInt(src.slice(i + 1, (i += 4) + 1), 16)) : c;
      } else if (q === '`' && src[i] === '$' && src[i + 1] === '{') return null;
      else s += src[i];
      if (i >= src.length) return null;
    }
    i++;
    out.push(s);
    while (/\s/.test(src[i]!)) i++;
    if (out.length < count) {
      if (src[i] !== ',') return null;
      i++;
    }
  }
  return out;
}

/** Every tm and tmn call with literal arguments in `sources` ({ file: text }): [key, english, where]. */
export function codeMessages(sources: Record<string, string>): [string, string, string][] {
  const out: [string, string, string][] = [];
  for (const [file, src] of Object.entries(sources)) {
    for (const m of src.matchAll(/(?<![\w.])(tmn?)\(/g)) {
      const where = `${file}:${src.slice(0, m.index).split('\n').length}`;
      // Examples in comments are not messages.
      if (/^\s*(\/\/|\*)/.test(src.slice(src.lastIndexOf('\n', m.index) + 1, m.index))) continue;
      const plural = m[1] === 'tmn';
      const args = literals(src, m.index + m[0].length, plural ? 3 : 2);
      if (!args) {
        // A key made in code (as opText.ts makes them) is collected from the definitions instead.
        if (/^\s*['"]/.test(src.slice(m.index + m[0].length))) throw new Error(`${where}: ${m[1]}() needs its English as a plain string`);
        continue;
      }
      if (plural) out.push([`${args[0]}_one`, args[1]!, where], [`${args[0]}_other`, args[2]!, where]);
      else out.push([args[0]!, args[1]!, where]);
    }
  }
  return out;
}

/**
 * The catalog: the modules, every operation's words, every landing page's, the words in data files
 * (`data`: [key, english, file]), then the code's messages.
 */
export function opMessages(
  ops: readonly OperationDef[],
  modules: readonly { id: string; title: string }[],
  landings: readonly Landing[],
  sources: Record<string, string>,
  data: readonly (readonly [string, string, string])[] = [],
): Messages {
  const out: Messages = {};
  for (const m of modules) put(out, `modules.${m.id}.title`, m.title, 'modules');
  for (const op of ops) {
    const k = `ops.${op.id}`;
    put(out, `${k}.title`, op.title, op.id);
    put(out, `${k}.description`, op.description, op.id);
    for (const p of op.params) {
      put(out, `${k}.params.${p.key}.label`, p.label, op.id);
      if (p.help) put(out, `${k}.params.${p.key}.help`, p.help, op.id);
      if (p.type === 'text' && p.placeholder) put(out, `${k}.params.${p.key}.placeholder`, p.placeholder, op.id);
      if (p.type === 'number' && p.unit) put(out, `${k}.params.${p.key}.unit`, p.unit, op.id);
      if (p.type === 'select') for (const o of p.options) put(out, `${k}.params.${p.key}.options.${optionKey(o.value)}`, o.label, op.id);
    }
  }
  for (const l of landings) {
    const k = `landings.${l.slug}`;
    put(out, `${k}.title`, l.title, l.slug);
    put(out, `${k}.description`, l.description, l.slug);
    put(out, `${k}.inputLabel`, l.inputLabel, l.slug);
    l.highlights.forEach((h, i) => put(out, `${k}.highlights.${i}`, h, l.slug));
    l.faq.forEach((f, i) => {
      put(out, `${k}.faq.${i}.q`, f.q, l.slug);
      put(out, `${k}.faq.${i}.a`, f.a, l.slug);
    });
  }
  for (const [key, english, where] of data) put(out, key, english, where);
  for (const [key, english, where] of codeMessages(sources)) put(out, key, english, where);
  return out;
}
