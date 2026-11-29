import { parsePageGroups, parsePageList } from '../modules/pdf/pageRanges';

/**
 * Converts between the page-range text the PDF tools take ("1-3, 7") and
 * what the page picker shows: selected pages, a page order, or cuts between
 * pages. Indices are 0-based; the text is 1-based, as people count.
 */

/** Write 0-based pages as compact range text, keeping their order: [0,1,2,6] → "1-3, 7". Runs of three or more become ranges. */
export function formatPages(pages: readonly number[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i < pages.length) {
    let j = i;
    const step = pages[i + 1] !== undefined ? pages[i + 1]! - pages[i]! : 0;
    if (step === 1 || step === -1) while (j + 1 < pages.length && pages[j + 1]! - pages[j]! === step) j++;
    if (j - i >= 2) {
      parts.push(`${pages[i]! + 1}-${pages[j]! + 1}`);
      i = j + 1;
    } else {
      parts.push(String(pages[i]! + 1));
      i++;
    }
  }
  return parts.join(', ');
}

/** Pages listed in `expr` (in order, repeats kept), or null if it doesn't fit this document. Empty text lists nothing. */
export function listPages(expr: string, count: number): number[] | null {
  if (expr.trim() === '') return [];
  try {
    return parsePageList(expr, count);
  } catch {
    return null;
  }
}

/** The error for `expr` in a document of `count` pages, or null. */
export function rangeError(expr: string, count: number): string | null {
  if (expr.trim() === '') return null;
  try {
    parsePageGroups(expr, count);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Selected pages as sorted, de-duplicated range text. */
export const formatSelection = (selected: Iterable<number>): string => formatPages([...new Set(selected)].sort((a, b) => a - b));

/**
 * Split ranges as cuts: the set of pages after which a new part starts.
 * Only ranges that split the document into consecutive parts, in order,
 * covering every page, can be shown this way; otherwise null.
 */
export function cutsFromRanges(expr: string, count: number): Set<number> | null {
  if (expr.trim() === '') return new Set();
  let groups: number[][];
  try {
    groups = parsePageGroups(expr, count);
  } catch {
    return null;
  }
  const cuts = new Set<number>();
  let next = 0;
  for (const g of groups) {
    for (const p of g) {
      if (p !== next) return null;
      next++;
    }
    cuts.add(next - 1);
  }
  if (next !== count) return null;
  cuts.delete(count - 1);
  return cuts;
}

/** Cuts back to range text: cuts after pages 2 and 4 of 7 → "1-3, 4-5, 6-7". */
export function rangesFromCuts(cuts: ReadonlySet<number>, count: number): string {
  const parts: string[] = [];
  let start = 0;
  for (let p = 0; p < count; p++) {
    if (cuts.has(p) || p === count - 1) {
      parts.push(start === p ? String(p + 1) : `${start + 1}-${p + 1}`);
      start = p + 1;
    }
  }
  return parts.join(', ');
}
