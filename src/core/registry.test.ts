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

  it('offers operations based on file kinds and counts, most specific first', () => {
    const registry = createRegistry();
    const ids = (kinds: Parameters<typeof registry.operationsFor>[0]) => registry.operationsFor(kinds).map((o) => o.id);
    const universal = ['archive.create', 'file.rename', 'file.hash', 'file.info'];

    expect(ids(['pdf'])).toEqual(['pdf.split', 'pdf.rotate', 'pdf.reorder', 'pdf.delete-pages', 'pdf.to-text', ...universal]);
    expect(ids(['pdf', 'pdf'])[0]).toBe('pdf.merge');
    expect(ids(['png', 'jpeg'])).toEqual(['image.strip-metadata', 'pdf.from-images', 'image.resize', 'image.convert', 'image.compress', 'image.canvas', 'image.background', 'image.watermark', 'image.duplicates', ...universal]);
    expect(ids(['svg'])).toEqual(['image.resize', 'image.convert', ...universal]);
    expect(ids(['svg', 'png'])).toEqual(['image.resize', 'image.convert', ...universal]);
    expect(ids(['csv', 'json'])).toEqual(['data.convert', 'data.combine-workbook', ...universal]);
    expect(ids(['xlsx'])).toEqual(['data.split-sheets', 'data.columns', 'data.convert', 'data.combine-workbook', ...universal]);
    expect(ids(['csv'])).toEqual(['data.columns', 'data.convert', 'data.combine-workbook', ...universal]);
    expect(ids(['zip'])).toEqual(['archive.extract', 'archive.inspect', ...universal]);
    // PDFs and images together can be combined into one PDF.
    expect(ids(['png', 'pdf'])).toEqual(['pdf.combine', ...universal]);
    expect(ids(['heic'])).toContain('pdf.from-images');
    // Markdown becomes a PDF, with the pictures it shows; pictures alone are not offered it.
    expect(ids(['markdown'])).toEqual(['pdf.from-markdown', ...universal]);
    expect(ids(['markdown', 'png'])).toEqual(['pdf.from-markdown', ...universal]);
    expect(ids(['png'])).not.toContain('pdf.from-markdown');
    // Finding duplicates takes two photos or more.
    expect(ids(['jpeg'])).not.toContain('image.duplicates');
    expect(ids(['jpeg', 'jpeg'])).toContain('image.duplicates');
    // Files with one list among them can be renamed from it.
    expect(ids(['jpeg', 'jpeg', 'csv'])).toEqual(['archive.create', 'file.rename', 'file.rename-from-list', 'file.hash', 'file.info']);
    expect(ids(['png', 'xlsx'])).toContain('file.rename-from-list');
    expect(ids(['png', 'csv', 'csv'])).not.toContain('file.rename-from-list');
    expect(ids(['csv', 'json'])).not.toContain('file.rename-from-list');
    expect(ids(['csv', 'pdf'])).toEqual(['archive.create', 'file.rename', 'file.rename-from-list', 'file.hash', 'file.info']);
    // Other mixes, and unrecognised files, get the generic file tools.
    expect(ids(['json', 'pdf'])).toEqual(universal);
    expect(ids(['unknown'])).toEqual(universal);
    expect(ids([])).toEqual([]);
  });

  it('searches titles and keywords', () => {
    const registry = createRegistry();
    expect(registry.search('combine').map((o) => o.id)).toEqual(['pdf.merge', 'pdf.from-images', 'pdf.combine', 'video.merge', 'audio.merge', 'data.combine-workbook']);
    expect(registry.search('webp').map((o) => o.id)).toContain('image.convert');
  });

  it('every registered operation has valid default params', () => {
    for (const op of createRegistry().list()) {
      for (const p of op.params) {
        // Settings the user must fill in themselves: the pages to keep or delete, a watermark's text.
        if (p.type === 'text' && p.validate && !['pdf.reorder', 'pdf.delete-pages', 'image.watermark'].includes(op.id)) {
          expect(p.validate(p.default), `${op.id}.${p.key}`).toBeNull();
        }
      }
    }
  });
});
