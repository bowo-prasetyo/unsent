import { describe, expect, it } from 'vitest';
import { groupLabel, parsePageGroups, parsePageList, validatePageExpr } from './pageRanges';

describe('page ranges', () => {
  it.each([
    ['', 5, [0, 1, 2, 3, 4]],
    ['3', 5, [2]],
    ['1-3, 5', 5, [0, 1, 2, 4]],
    ['4-', 5, [3, 4]],
    ['-2', 5, [0, 1]],
    ['3-1', 5, [2, 1, 0]],
    ['last', 5, [4]],
    ['last-1', 5, [4, 3, 2, 1, 0]],
    ['3 - last', 5, [2, 3, 4]],
    ['LAST', 5, [4]],
    ['2, 2', 5, [1, 1]],
  ])('%j of %i pages', (expr, count, expected) => {
    expect(parsePageList(expr, count)).toEqual(expected);
  });

  it('keeps groups separate', () => {
    expect(parsePageGroups('1-2, 3', 3)).toEqual([[0, 1], [2]]);
  });

  it('rejects out-of-range and malformed input', () => {
    expect(() => parsePageList('6', 5)).toThrow(/out of range/);
    expect(() => parsePageList('0', 5)).toThrow(/out of range/);
    expect(() => parsePageList('a', 5)).toThrow(/not a page number/);
    expect(() => parsePageList('1-2-3', 5)).toThrow(/not a page number/);
  });

  it('validates syntax without a page count', () => {
    expect(validatePageExpr('1-3, 5-, last')).toBeNull();
    expect(validatePageExpr('')).toBeNull();
    expect(validatePageExpr('1,x')).toMatch(/not a page number/);
    expect(validatePageExpr('0-2')).toMatch(/numbered from 1/);
  });

  it('labels groups', () => {
    expect(groupLabel([4])).toBe('5');
    expect(groupLabel([0, 1, 2])).toBe('1-3');
  });
});
