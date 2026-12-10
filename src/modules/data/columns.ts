import { tm } from '../../i18n/messages';
import type { Cell } from './xlsx';

/**
 * Editing a table's columns and rows, for product lists and other
 * spreadsheets: keep, reorder, rename or remove columns, trim spaces, and
 * remove empty and duplicate rows. Cells are kept exactly as read (text
 * stays text, "00123" stays "00123"); the first row is the header.
 * Pure, so it is tested on its own; impl.ts reads and writes the files.
 */

export interface ColumnSpec {
  /** A column of the table, by name (or by number, 1 for the first). */
  from: string;
  /** Its new name; the same as `from` when it is not renamed. */
  to: string;
}

/**
 * Read a list of columns: separated by commas or new lines, each "name" or
 * "name > new name". A name holding a comma or ">" is written in double
 * quotes, as in CSV.
 */
export function parseColumnList(text: string): ColumnSpec[] {
  const specs: ColumnSpec[] = [];
  const parts: string[][] = [[]];
  let current = '';
  let quoted = false;
  let wasQuoted = false;
  const push = () => {
    parts.at(-1)!.push(wasQuoted ? current : current.trim());
    current = '';
    wasQuoted = false;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        current += '"';
        i++;
      } else if (c === '"') quoted = false;
      else current += c;
    } else if (c === '"' && current.trim() === '') {
      quoted = true;
      wasQuoted = true;
      current = '';
    } else if (c === '>') push();
    else if (c === ',' || c === '\n' || c === '\r') {
      push();
      parts.push([]);
    } else if (!wasQuoted) current += c;
  }
  if (quoted) throw new Error(tm('tools.code.columns.quote', 'A double quote is not closed.'));
  push();
  for (const p of parts) {
    if (p.length === 1 && p[0] === '') continue;
    if (p.length > 2 || p.some((x) => x === '')) throw new Error(tm('tools.code.columns.item', 'Write each column as “name” or “name > new name”, separated by commas.'));
    specs.push({ from: p[0]!, to: p[1] ?? p[0]! });
  }
  return specs;
}

export function validateColumnList(text: string): string | null {
  try {
    parseColumnList(text);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

const text = (c: Cell): string => (c === null ? '' : String(c));

/**
 * The index of a column: its exact name, else its name ignoring case and
 * spaces around it, else its number. -1 when there is none.
 */
export function findColumn(header: readonly Cell[], name: string): number {
  const names = header.map((h) => text(h).trim());
  const exact = names.indexOf(name.trim());
  if (exact >= 0) return exact;
  const lower = name.trim().toLowerCase();
  const loose = names.findIndex((h) => h.toLowerCase() === lower);
  if (loose >= 0) return loose;
  if (/^\d+$/.test(name.trim())) {
    const n = Number(name.trim());
    if (n >= 1 && n <= header.length) return n - 1;
  }
  return -1;
}

/** An error naming the columns the table has, so the fix is in the message. */
function unknownColumns(missing: string[], header: readonly Cell[]): Error {
  return new Error(
    tm('tools.code.columns.unknown', 'No column called {{missing}}. The columns are: {{columns}}.', {
      missing: missing.map((m) => `“${m}”`).join(', '),
      columns: header.map((h) => `“${text(h)}”`).join(', '),
    }),
  );
}

export interface EditOptions {
  /** Keep only these columns, in this order (renamed as given); or remove them. Empty: every column, in place. */
  mode: 'keep' | 'remove';
  columns: ColumnSpec[];
  trim: boolean;
  dropEmpty: boolean;
  dedupe: boolean;
  /** Rows are duplicates when this column matches; empty: when every kept cell matches. */
  key: string;
}

export interface EditResult {
  rows: Cell[][];
  trimmedCells: number;
  emptyRows: number;
  duplicateRows: number;
}

export function editTable(table: readonly (readonly Cell[])[], opts: EditOptions): EditResult {
  const [header = [], ...body] = table;
  const width = Math.max(header.length, ...body.map((r) => r.length));
  // Rows as long as the widest, so every column has a cell in every row.
  let rows = body.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? null));
  const head = Array.from({ length: width }, (_, i) => header[i] ?? null);

  // Which columns, in which order, under which names.
  const missing = opts.columns.filter((s) => findColumn(head, s.from) < 0).map((s) => s.from);
  if (missing.length) throw unknownColumns(missing, head);
  let picks: { index: number; name: Cell }[];
  if (opts.columns.length === 0) picks = head.map((name, index) => ({ index, name }));
  else if (opts.mode === 'remove') {
    const gone = new Set(opts.columns.map((s) => findColumn(head, s.from)));
    picks = head.map((name, index) => ({ index, name })).filter((p) => !gone.has(p.index));
  } else picks = opts.columns.map((s) => ({ index: findColumn(head, s.from), name: s.to === s.from ? head[findColumn(head, s.from)]! : s.to }));

  let trimmedCells = 0;
  if (opts.trim) {
    rows = rows.map((r) =>
      r.map((c) => {
        if (typeof c !== 'string') return c;
        // Spaces at either end, and runs of spaces inside, as pasted text often has.
        const t = c.replace(/[ \t ]+/g, ' ').trim();
        if (t !== c) trimmedCells++;
        return t;
      }),
    );
  }

  let emptyRows = 0;
  if (opts.dropEmpty) {
    const before = rows.length;
    rows = rows.filter((r) => r.some((c) => text(c).trim() !== ''));
    emptyRows = before - rows.length;
  }

  let duplicateRows = 0;
  if (opts.dedupe) {
    let keyOf: (r: Cell[]) => string;
    if (opts.key.trim()) {
      const k = findColumn(head, opts.key);
      if (k < 0) throw unknownColumns([opts.key.trim()], head);
      keyOf = (r) => text(r[k]!).trim().toLowerCase();
    } else keyOf = (r) => JSON.stringify(picks.map((p) => r[p.index]));
    const seen = new Set<string>();
    const before = rows.length;
    // Rows without a key value are never duplicates of each other: they are kept.
    rows = rows.filter((r) => {
      const key = keyOf(r);
      if (opts.key.trim() && key === '') return true;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    duplicateRows = before - rows.length;
  }

  const out = [picks.map((p) => p.name), ...rows.map((r) => picks.map((p) => r[p.index]!))];
  return { rows: out, trimmedCells, emptyRows, duplicateRows };
}
