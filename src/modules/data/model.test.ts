import { describe, expect, it } from 'vitest';
import { findRows, flatten, sanitizeXmlNames, toTable, toXmlDocument, typeColumn, typeValue, unflatten, xmlName } from './model';

describe('typeValue', () => {
  it.each([
    ['42', 42],
    ['-3.25', -3.25],
    ['0', 0],
    ['true', true],
    ['FALSE', false],
    ['00123', '00123'],
    ['1.50', '1.50'],
    ['1e5', '1e5'],
    ['12345678901234567890', '12345678901234567890'],
    ['+1', '+1'],
    ['', ''],
    [' 42', ' 42'],
    ['yes', 'yes'],
  ])('%j -> %j', (input, expected) => {
    expect(typeValue(input)).toBe(expected);
  });
});

describe('typeColumn', () => {
  it('converts only uniformly typed columns', () => {
    expect(typeColumn(['1', '2', ''])).toEqual([1, 2, null]);
    expect(typeColumn(['00123', '90210'])).toEqual(['00123', '90210']);
    expect(typeColumn(['true', 'false'])).toEqual([true, false]);
    expect(typeColumn(['1', 'true'])).toEqual(['1', 'true']);
    expect(typeColumn(['', ''])).toEqual(['', '']);
  });
});

describe('flatten / unflatten', () => {
  const nested = { id: 1, address: { city: 'Oslo', zip: '0150' }, tags: ['a', 'b'], empty: {} };
  it('flattens with dotted paths', () => {
    expect(flatten(nested)).toEqual({ id: 1, 'address.city': 'Oslo', 'address.zip': '0150', 'tags.0': 'a', 'tags.1': 'b', empty: '{}' });
  });
  it('round-trips', () => {
    const { empty: _drop, ...rest } = nested;
    expect(unflatten(flatten(rest))).toEqual(rest);
  });
});

describe('findRows / toTable', () => {
  it('finds the table inside wrapper objects', () => {
    const doc = { catalog: { '@version': '1', book: [{ id: 1 }, { id: 2 }] } };
    expect(findRows(doc)).toEqual({ rows: [{ id: 1 }, { id: 2 }], path: 'catalog.book' });
  });
  it('treats a single object as one row', () => {
    expect(findRows({ a: 1, b: 2 })).toEqual({ rows: [{ a: 1, b: 2 }], path: '' });
  });
  it('unions columns in first-seen order and fills gaps', () => {
    expect(toTable([{ a: 1 }, { b: 2, a: 3 }])).toEqual({ columns: ['a', 'b'], body: [[1, null], [3, 2]], flattened: false });
  });
  it('handles arrays of arrays and scalars', () => {
    expect(toTable([[1, 2], [3]]).body).toEqual([[1, 2], [3, null]]);
    expect(toTable(['x', 'y'])).toMatchObject({ columns: ['value'], body: [['x'], ['y']] });
  });
});

describe('xml helpers', () => {
  it('sanitizes names', () => {
    expect(xmlName('first name')).toBe('first_name');
    expect(xmlName('1st')).toBe('_1st');
    expect(xmlName('xmlThing')).toBe('_xmlThing');
    expect(xmlName('@id')).toBe('@id');
    expect(sanitizeXmlNames({ 'a b': [{ ok: 1 }] })).toEqual({ value: { a_b: [{ ok: 1 }] }, renamed: true });
  });
  it('produces a single root', () => {
    expect(toXmlDocument({ book: { title: 'x' } }, 'root')).toEqual({ book: { title: 'x' } });
    expect(toXmlDocument([{ a: 1 }], 'root')).toEqual({ root: { item: [{ a: 1 }] } });
    expect(toXmlDocument({ a: 1, b: 2 }, 'data')).toEqual({ data: { a: 1, b: 2 } });
    expect(toXmlDocument({ items: [1, 2] }, 'root')).toEqual({ root: { items: [1, 2] } });
  });
});
