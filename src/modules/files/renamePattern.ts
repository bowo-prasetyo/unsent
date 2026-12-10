import { tm } from '../../i18n/messages';
/**
 * Batch-rename patterns. Tokens:
 *   {name}   original name without extension     {ext}    original extension
 *   {n}      counter (start at "Start number")    {n:3}    zero-padded counter: 001
 *   {date}   file date, YYYY-MM-DD                {time}   file time, HH-MM-SS
 *   {type}   detected type (pdf, png, csv…)
 * Find/replace applies to {name} first (plain text or regex); case
 * conversion applies to the final name. Folder paths are kept as they are.
 */

export interface RenameOptions {
  pattern: string;
  find: string;
  replace: string;
  regex: boolean;
  caseMode: 'keep' | 'lower' | 'upper' | 'slug';
  start: number;
}

export interface RenameInput {
  name: string;
  kind: string;
  lastModified?: number;
}

const TOKEN = /\{(name|ext|n(?::(\d{1,2}))?|date|time|type)\}/g;

export function validatePattern(pattern: string): string | null {
  if (!pattern.trim()) return tm('tools.code.rename.enterPattern', 'Enter a pattern, e.g. {name}.{ext}');
  const unknown = pattern.replace(TOKEN, '').match(/\{[^}]*\}/);
  return unknown ? tm('tools.code.rename.unknownToken', 'Unknown token {{token}}', { token: unknown[0] }) : null;
}

export function validateRegex(source: string): string | null {
  try {
    new RegExp(source, 'g');
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : tm('tools.code.rename.invalidRegex', 'Invalid regular expression');
  }
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

export function splitPath(path: string): { dir: string; base: string; ext: string } {
  const slash = path.lastIndexOf('/');
  const dir = path.slice(0, slash + 1);
  const file = path.slice(slash + 1);
  const dot = file.lastIndexOf('.');
  return dot > 0 ? { dir, base: file.slice(0, dot), ext: file.slice(dot + 1) } : { dir, base: file, ext: '' };
}

/** Characters that are invalid in file names on Windows, macOS or Linux. */
export const UNSAFE = /[\\/:*?"<>|\u0000-\u001f]/g;

function applyCase(name: string, mode: RenameOptions['caseMode']): string {
  switch (mode) {
    case 'lower':
      return name.toLowerCase();
    case 'upper':
      return name.toUpperCase();
    case 'slug': {
      const dot = name.lastIndexOf('.');
      const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
      const slug = base
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      return `${slug || 'file'}${ext.toLowerCase()}`;
    }
    default:
      return name;
  }
}

export function renameOne(file: RenameInput, index: number, opts: RenameOptions): string {
  const { dir, base, ext } = splitPath(file.name);
  let name = base;
  if (opts.find) {
    name = opts.regex ? name.replace(new RegExp(opts.find, 'g'), opts.replace) : name.split(opts.find).join(opts.replace);
  }
  const date = file.lastModified !== undefined ? new Date(file.lastModified) : undefined;
  const n = opts.start + index;
  let result = opts.pattern.replace(TOKEN, (_m, token: string, width?: string) => {
    if (token === 'name') return name;
    if (token === 'ext') return ext;
    if (token === 'type') return file.kind;
    if (token === 'date') return date ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` : 'nodate';
    if (token === 'time') return date ? `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}` : 'notime';
    return pad(n, width ? Number(width) : 1);
  });
  result = result.replace(UNSAFE, '-').replace(/\.+$/, '').trim();
  result = applyCase(result, opts.caseMode);
  return dir + (result || `file-${n}`);
}
