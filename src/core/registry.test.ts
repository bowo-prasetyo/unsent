import { describe, expect, it } from 'vitest';
import { createRegistry } from '../modules';
import { OperationRegistry } from './registry';
import { fakeOp } from './testing';

describe('OperationRegistry', () => {
  it('rejects duplicate ids and mismatched modules', () => {
    const r = new OperationRegistry().register(fakeOp({ id: 'x.a' }));
    expect(() => r.register(fakeOp({ id: 'x.a' }))).toThrow(/already registered/);
    expect(() => r.register(fakeOp({ id: 'x.b', module: 'y' }))).toThrow(/must start with/);
  });

  it('offers operations based on file kinds and counts', () => {
    const registry = createRegistry();
    const ids = (kinds: Parameters<typeof registry.operationsFor>[0]) => registry.operationsFor(kinds).map((o) => o.id);

    expect(ids(['pdf'])).toEqual(['pdf.split', 'pdf.rotate', 'pdf.reorder', 'pdf.delete-pages']);
    expect(ids(['pdf', 'pdf'])).toContain('pdf.merge');
    expect(ids(['png', 'jpeg'])).toEqual(['image.resize', 'image.convert', 'image.compress']);
    expect(ids(['png', 'pdf'])).toEqual([]);
    expect(ids(['unknown'])).toEqual([]);
    expect(ids([])).toEqual([]);
  });

  it('searches titles and keywords', () => {
    const registry = createRegistry();
    expect(registry.search('combine').map((o) => o.id)).toEqual(['pdf.merge']);
    expect(registry.search('webp').map((o) => o.id)).toContain('image.convert');
  });

  it('every registered operation has valid default params', () => {
    for (const op of createRegistry().list()) {
      for (const p of op.params) {
        if (p.type === 'text' && p.validate && !['pdf.reorder', 'pdf.delete-pages'].includes(op.id)) {
          expect(p.validate(p.default), `${op.id}.${p.key}`).toBeNull();
        }
      }
    }
  });
});
