import { tm, tmn } from '../../i18n/messages';
/**
 * Page-range syntax shared by all PDF operations (1-based, as users count):
 *
 *   ""            all pages
 *   "3"           page 3
 *   "1-3, 7"      pages 1, 2, 3, 7
 *   "5-"          page 5 to the end
 *   "-3"          pages 1 to 3
 *   "4-2"         pages 4, 3, 2 (reversed, useful for reordering)
 *   "last"        the last page, so "last-1" reverses the whole document
 */

export class PageRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PageRangeError';
  }
}

type Token = { kind: 'number'; value: number } | { kind: 'last' };

function parseToken(raw: string): Token {
  const t = raw.trim().toLowerCase();
  if (t === 'last') return { kind: 'last' };
  if (!/^\d+$/.test(t)) throw new PageRangeError(tm('tools.code.pageRanges.pageNumber', '"{{value}}" is not a page number', { value: raw.trim() }));
  return { kind: 'number', value: Number(t) };
}

/** Parse "a-b" syntax into its two (possibly open) ends without knowing the page count. */
function parseGroupSyntax(group: string): [Token | null, Token | null] {
  const parts = group.split('-');
  if (parts.length === 1) {
    const t = parseToken(parts[0]!);
    return [t, t];
  }
  if (parts.length !== 2) throw new PageRangeError(tm('tools.code.pageRanges.pageNumber', '"{{value}}" is not a page number', { value: group.trim() }));
  const [a, b] = parts as [string, string];
  return [a.trim() === '' ? null : parseToken(a), b.trim() === '' ? null : parseToken(b)];
}

function resolveToken(t: Token | null, fallback: number, pageCount: number): number {
  if (t === null) return fallback;
  return t.kind === 'number' ? t.value : pageCount;
}

/** Parse one group such as "2-5" into zero-based page indices. */
function parseGroup(group: string, pageCount: number): number[] {
  const [a, b] = parseGroupSyntax(group);
  const start = resolveToken(a, 1, pageCount);
  const end = resolveToken(b, pageCount, pageCount);
  for (const n of [start, end]) {
    if (n < 1 || n > pageCount) {
      throw new PageRangeError(tmn('tools.code.pageRanges.outOfRange', 'Page {{n}} is out of range (document has {{count}} page)', 'Page {{n}} is out of range (document has {{count}} pages)', pageCount, { n }));
    }
  }
  const step = start <= end ? 1 : -1;
  const pages: number[] = [];
  for (let n = start; n !== end + step; n += step) pages.push(n - 1);
  return pages;
}

const groupsOf = (expr: string): string[] => expr.split(',').filter((g) => g.trim() !== '');

/** Parse a range expression into groups of zero-based indices (one group per comma). */
export function parsePageGroups(expr: string, pageCount: number): number[][] {
  if (pageCount < 1) throw new PageRangeError(tm('tools.code.pageRanges.documentHasPages', 'Document has no pages'));
  if (expr.trim() === '') return [Array.from({ length: pageCount }, (_, i) => i)];
  return groupsOf(expr).map((g) => parseGroup(g, pageCount));
}

/** Parse a range expression into a flat list of zero-based indices, in the given order. */
export function parsePageList(expr: string, pageCount: number): number[] {
  return parsePageGroups(expr, pageCount).flat();
}

/** Syntax-only validation for form fields, before the page count is known. */
export function validatePageExpr(expr: string): string | null {
  try {
    for (const g of groupsOf(expr)) {
      const [a, b] = parseGroupSyntax(g);
      if ((a?.kind === 'number' && a.value < 1) || (b?.kind === 'number' && b.value < 1)) {
        return tm('tools.code.pageRanges.fromOne', 'Pages are numbered from 1');
      }
    }
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Compact label for a group of zero-based indices, e.g. [0,1,2] -> "1-3", [4] -> "5". */
export function groupLabel(group: number[]): string {
  if (group.length === 0) return '';
  const first = group[0]! + 1;
  const last = group[group.length - 1]! + 1;
  return group.length === 1 ? String(first) : `${first}-${last}`;
}
