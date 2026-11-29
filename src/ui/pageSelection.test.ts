import { describe, expect, it } from 'vitest';
import { cutsFromRanges, formatPages, formatSelection, listPages, rangeError, rangesFromCuts } from './pageSelection';
import { parsePageList } from '../modules/pdf/pageRanges';

describe('page selection text', () => {
  it.each([
    [[], ''],
    [[0], '1'],
    [[0, 1], '1, 2'],
    [[0, 1, 2, 6], '1-3, 7'],
    [[4, 3, 2, 1, 0], '5-1'],
    [[2, 0, 1], '3, 1, 2'],
    [[0, 1, 2, 2, 3, 4], '1-3, 3-5'],
  ])('formats %j as "%s"', (pages, text) => {
    expect(formatPages(pages)).toBe(text);
    // And it reads back as the same list.
    if (pages.length) expect(parsePageList(text, 10)).toEqual(pages);
  });

  it('sorts and de-duplicates a selection', () => {
    expect(formatSelection([5, 1, 2, 3, 1])).toBe('2-4, 6');
  });

  it('lists pages from text, or null when the text does not fit the document', () => {
    expect(listPages('', 5)).toEqual([]);
    expect(listPages('last-1', 3)).toEqual([2, 1, 0]);
    expect(listPages('9', 3)).toBeNull();
    expect(listPages('abc', 3)).toBeNull();
    expect(rangeError('9', 3)).toMatch(/out of range \(document has 3 pages\)/);
    expect(rangeError('2-3', 3)).toBeNull();
  });

  it('turns split ranges into cuts and back', () => {
    expect(cutsFromRanges('1-3, 4-5, 6-7', 7)).toEqual(new Set([2, 4]));
    expect(rangesFromCuts(new Set([2, 4]), 7)).toBe('1-3, 4-5, 6-7');
    expect(rangesFromCuts(new Set([0]), 2)).toBe('1, 2');
    expect(rangesFromCuts(new Set(), 3)).toBe('1-3');
    expect(cutsFromRanges('', 4)).toEqual(new Set());
    expect(cutsFromRanges('1-2, 3-', 4)).toEqual(new Set([1]));
  });

  it('cannot show ranges that skip, repeat or reorder pages as cuts', () => {
    expect(cutsFromRanges('1-2, 4', 4)).toBeNull();
    expect(cutsFromRanges('3-4, 1-2', 4)).toBeNull();
    expect(cutsFromRanges('1-3, 3-4', 4)).toBeNull();
    expect(cutsFromRanges('5', 4)).toBeNull();
  });
});
