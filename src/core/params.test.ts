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

describe('picture settings', () => {
  // A 1×1 transparent PNG.
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const defs: ParamDef[] = [
    { key: 'kind', type: 'select', label: 'Kind', default: 'text', options: [{ value: 'text', label: 'Text' }, { value: 'logo', label: 'Logo' }] },
    { key: 'logo', type: 'image', label: 'Logo', default: '', maxBytes: 100, validate: (v, values) => (values?.kind === 'logo' && !v ? 'Choose a logo' : null) },
  ];

  it('accepts none, or a PNG, JPEG or WebP data: URL', () => {
    expect(paramErrors(defs, { kind: 'text', logo: '' })).toEqual({});
    expect(paramErrors(defs, { kind: 'logo', logo: png })).toEqual({});
  });

  it('refuses other kinds of value', () => {
    for (const bad of ['data:image/svg+xml;base64,PHN2Zy8+', 'data:text/html;base64,PGI+', 'https://example.org/logo.png', 'data:image/png,raw', 'data:image/png;base64,ab c', 42]) {
      expect(paramErrors(defs, { kind: 'logo', logo: bad as string }).logo, String(bad)).toMatch(/PNG, JPEG or WebP/);
    }
  });

  it('refuses a picture larger than allowed', () => {
    const big = `data:image/png;base64,${'A'.repeat(200)}`;
    expect(paramErrors(defs, { kind: 'logo', logo: big }).logo).toMatch(/at most 0 KB/);
  });

  it('lets a setting check the others', () => {
    expect(paramErrors(defs, { kind: 'logo', logo: '' }).logo).toBe('Choose a logo');
    expect(() => resolveParams(defs, { kind: 'logo' })).toThrow('Choose a logo');
    expect(resolveParams(defs, { kind: 'text' })).toEqual({ kind: 'text', logo: '' });
  });

  it('reads the size and bytes of a data: URL', async () => {
    const { dataUrlBytes, dataUrlToBlob } = await import('./params');
    const blob = dataUrlToBlob(png);
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBe(dataUrlBytes(png));
    expect(new Uint8Array(await blob.arrayBuffer()).slice(1, 4)).toEqual(new TextEncoder().encode('PNG'));
  });
});
