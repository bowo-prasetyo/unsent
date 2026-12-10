import { tm } from '../../i18n/messages';
import { splitPath, UNSAFE } from './renamePattern';

/**
 * Renaming files from a list (CSV or Excel): a row per file, one column with
 * the files' current names and another with their new names, such as a
 * product list with each photo's file name and its SKU. Pure, so it is
 * tested on its own; impl.ts reads the list.
 */

/** A file name as the list may write it: without folders, in any case, with or without its extension. */
export function nameKeys(name: string): string[] {
  const { base, ext } = splitPath(name.replace(/^.*[\\/]/, '').trim());
  const full = (ext ? `${base}.${ext}` : base).toLowerCase();
  return ext ? [full, base.toLowerCase()] : [full];
}

/** Find a column by name (ignoring case and spaces around it) or number. -1 when there is none. */
export function columnIndex(header: readonly string[], name: string): number {
  const n = name.trim().toLowerCase();
  const i = header.findIndex((h) => h.trim().toLowerCase() === n);
  if (i >= 0) return i;
  return /^\d+$/.test(n) && Number(n) >= 1 && Number(n) <= header.length ? Number(n) - 1 : -1;
}

export interface Columns {
  from: number;
  to: number;
}

/**
 * The columns to use. Given by name or number, or found: the column holding
 * the most of these files' names is the current names, and the first other
 * column is the new names.
 */
export function chooseColumns(header: readonly string[], body: readonly (readonly string[])[], fileNames: readonly string[], from: string, to: string): Columns {
  const columns = header.map((h) => `“${h}”`).join(', ');
  const named = (value: string, which: string) => {
    const i = columnIndex(header, value);
    if (i < 0) throw new Error(tm('tools.code.renameList.noColumn', 'The list has no column “{{name}}” ({{which}}). Its columns are: {{columns}}.', { name: value.trim(), which, columns }));
    return i;
  };
  let fromIndex: number;
  if (from.trim()) fromIndex = named(from, tm('tools.code.renameList.currentNames', 'current names'));
  else {
    const files = new Set(fileNames.flatMap(nameKeys));
    const hits = header.map((_, c) => body.filter((r) => nameKeys(r[c] ?? '').some((k) => k !== '' && files.has(k))).length);
    const best = Math.max(0, ...hits);
    if (best === 0) throw new Error(tm('tools.code.renameList.noMatch', 'No column of the list holds these files’ names. Its columns are: {{columns}}. Check the names, or choose the column in “Current names”.', { columns }));
    fromIndex = hits.indexOf(best);
  }
  let toIndex: number;
  if (to.trim()) toIndex = named(to, tm('tools.code.renameList.newNames', 'new names'));
  else {
    toIndex = header.findIndex((_, c) => c !== fromIndex);
    if (toIndex < 0) throw new Error(tm('tools.code.renameList.oneColumn', 'The list has only one column: add one with the new names.'));
  }
  if (toIndex === fromIndex) throw new Error(tm('tools.code.renameList.sameColumn', 'Choose different columns for the current and the new names.'));
  return { from: fromIndex, to: toIndex };
}

export interface PlanOptions {
  /** Add the file's extension to a new name that doesn't end with it. */
  keepExtension: boolean;
  /** Files the list doesn't name: kept with their names, or left out. */
  unmatched: 'keep' | 'skip';
}

export interface Plan {
  /** The new name of each file, in order; null for a file left out. */
  names: (string | null)[];
  renamed: number;
  notInList: number;
  /** Rows whose new name is empty or only unusable characters. */
  emptyNames: number;
}

/**
 * Each file's new name. Several files with the same new name (the photos of
 * one product) are numbered: "SKU.jpg", "SKU-2.jpg", "SKU-3.jpg", in the
 * files' order. Characters that file names can't hold become "-".
 */
export function planRenames(fileNames: readonly string[], body: readonly (readonly string[])[], columns: Columns, opts: PlanOptions): Plan {
  const targets = new Map<string, string>();
  for (const row of body) {
    const target = (row[columns.to] ?? '').trim();
    for (const k of nameKeys(row[columns.from] ?? '')) if (k && !targets.has(k)) targets.set(k, target);
  }
  let renamed = 0;
  let notInList = 0;
  let emptyNames = 0;
  const wanted = fileNames.map((name) => {
    const { dir, ext } = splitPath(name);
    const keys = nameKeys(name);
    const key = keys.find((k) => targets.has(k));
    if (key === undefined) {
      notInList++;
      return opts.unmatched === 'skip' ? null : { name, renamed: false };
    }
    let next = targets.get(key)!.replace(UNSAFE, '-').replace(/\.+$/, '').trim();
    if (!next.replace(/-/g, '')) {
      emptyNames++;
      return { name, renamed: false };
    }
    if (opts.keepExtension && ext && !next.toLowerCase().endsWith(`.${ext.toLowerCase()}`)) next = `${next}.${ext}`;
    renamed++;
    return { name: dir + next, renamed: true };
  });

  // Number repeated new names, and keep them clear of the names left as they were.
  const taken = new Set(wanted.flatMap((w) => (w && !w.renamed ? [w.name.toLowerCase()] : [])));
  const count = new Map<string, number>();
  const names = wanted.map((w) => {
    if (!w) return null;
    if (!w.renamed) return w.name;
    const { dir, base, ext } = splitPath(w.name);
    const dot = ext ? `.${ext}` : '';
    let n = count.get(w.name.toLowerCase()) ?? 0;
    let candidate: string;
    do {
      n++;
      candidate = n === 1 ? w.name : `${dir}${base}-${n}${dot}`;
    } while (taken.has(candidate.toLowerCase()));
    count.set(w.name.toLowerCase(), n);
    taken.add(candidate.toLowerCase());
    return candidate;
  });
  return { names, renamed, notInList, emptyNames };
}
