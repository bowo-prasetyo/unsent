import { describe, expect, it } from 'vitest';
import { ParamError, defaultParams, paramErrors, resolveParams } from './params';
import type { ParamDef } from './types';

const defs: ParamDef[] = [
  { key: 'width', type: 'number', label: 'Width', default: 100, min: 0, max: 1000, integer: true },
  { key: 'fmt', type: 'select', label: 'Format', default: 'png', options: [{ value: 'png', label: 'PNG' }, { value: 'jpeg', label: 'JPEG' }] },
  { key: 'keep', type: 'boolean', label: 'Keep', default: true },
  { key: 'name', type: 'text', label: 'Name', default: 'x', validate: (v) => (v ? null : 'required') },
];

describe('params', () => {
  it('fills defaults and drops unknown keys', () => {
    expect(resolveParams(defs, { width: 5, bogus: 1 })).toEqual({ width: 5, fmt: 'png', keep: true, name: 'x' });
    expect(defaultParams(defs)).toEqual({ width: 100, fmt: 'png', keep: true, name: 'x' });
  });

  it('rejects invalid values', () => {
    expect(() => resolveParams(defs, { width: 1.5 })).toThrow(ParamError);
    expect(() => resolveParams(defs, { width: 2000 })).toThrow(/at most 1,000/);
    expect(() => resolveParams(defs, { fmt: 'gif' })).toThrow(/one of png, jpeg/);
    expect(() => resolveParams(defs, { name: '' })).toThrow(/required/);
  });

  it('reports errors by key without throwing', () => {
    expect(paramErrors(defs, { width: -1, fmt: 'png', keep: 'yes', name: 'ok' })).toEqual({
      width: 'Width must be at least 0',
      keep: 'Keep must be true or false',
    });
  });
});
