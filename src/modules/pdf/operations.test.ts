import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeInline } from '../../core/executor';
import { runRecipe } from '../../core/pipeline';
import { InlineExecutor } from '../../core/executor';
import type { StudioFile } from '../../core/types';
import { createRegistry } from '..';

const registry = createRegistry();
const signal = new AbortController().signal;

/** A PDF whose page N is (100+N) points wide and says "Page N", so order is checkable. */
async function makePdf(name: string, pages: number, opts: { title?: string; outline?: boolean } = {}): Promise<StudioFile> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const page = doc.addPage([100 + i, 200]);
    page.drawText(`Page ${i}`, { x: 10, y: 100, size: 12, font });
  }
  if (opts.title) doc.setTitle(opts.title);
  doc.setAuthor('Ada');
  doc.setKeywords(['alpha', 'beta']);
  doc.setProducer('Original Producer');
  doc.setCreationDate(new Date('2020-01-02T03:04:05Z'));
  doc.setModificationDate(new Date('2021-01-02T03:04:05Z'));
  if (opts.outline) doc.catalog.set(PDFName.of('Outlines'), doc.context.obj({}));
  const bytes = await doc.save();
  return { name, kind: 'pdf', blob: new Blob([bytes as Uint8Array<ArrayBuffer>]) };
}

const load = async (f: StudioFile) => PDFDocument.load(new Uint8Array(await f.blob.arrayBuffer()), { updateMetadata: false });
const widths = async (f: StudioFile) => (await load(f)).getPages().map((p) => p.getWidth() - 100);
const run = (opId: string, inputs: StudioFile[], params = {}) => executeInline(registry, opId, inputs, params, signal);

describe('pdf.merge', () => {
  it('merges in order and keeps the first document metadata', async () => {
    const a = await makePdf('a.pdf', 2, { title: 'First' });
    const b = await makePdf('b.pdf', 3, { title: 'Second' });
    const { outputs, warnings } = await run('pdf.merge', [a, b], { fileName: 'out' });
    expect(outputs).toHaveLength(1);
    expect(outputs[0]!.name).toBe('out.pdf');
    expect(await widths(outputs[0]!)).toEqual([1, 2, 1, 2, 3]);
    const doc = await load(outputs[0]!);
    expect(doc.getTitle()).toBe('First');
    expect(doc.getAuthor()).toBe('Ada');
    expect(doc.getKeywords()).toBe('alpha beta');
    expect(doc.getProducer()).toBe('Original Producer');
    expect(doc.getCreationDate()?.toISOString()).toBe('2020-01-02T03:04:05.000Z');
    expect(doc.getModificationDate()?.toISOString()).toBe('2021-01-02T03:04:05.000Z');
    expect(warnings).toEqual([]);
  });

  it('warns about document-level features it drops', async () => {
    const a = await makePdf('a.pdf', 1, { outline: true });
    const b = await makePdf('b.pdf', 1);
    const { warnings } = await run('pdf.merge', [a, b]);
    expect(warnings[0]).toMatch(/"a.pdf" has bookmarks/);
  });

  it('needs two files', async () => {
    await expect(run('pdf.merge', [await makePdf('a.pdf', 1)])).rejects.toThrow(/at least 2/);
  });
});

describe('pdf.split', () => {
  it('splits every page', async () => {
    const { outputs } = await run('pdf.split', [await makePdf('doc.pdf', 3)]);
    expect(outputs.map((o) => o.name)).toEqual(['doc-p1.pdf', 'doc-p2.pdf', 'doc-p3.pdf']);
    expect(await widths(outputs[2]!)).toEqual([3]);
  });

  it('splits by ranges and keeps metadata', async () => {
    const { outputs } = await run('pdf.split', [await makePdf('doc.pdf', 5, { title: 'T' })], { mode: 'ranges', pages: '1-2, 3-' });
    expect(outputs.map((o) => o.name)).toEqual(['doc-p1-2.pdf', 'doc-p3-5.pdf']);
    expect(await widths(outputs[1]!)).toEqual([3, 4, 5]);
    expect((await load(outputs[0]!)).getTitle()).toBe('T');
  });
});

describe('pdf.rotate', () => {
  it('rotates selected pages cumulatively', async () => {
    const once = (await run('pdf.rotate', [await makePdf('d.pdf', 3)], { angle: '90', pages: '2-' })).outputs[0]!;
    const twice = (await run('pdf.rotate', [once], { angle: '270', pages: '3' })).outputs[0]!;
    expect((await load(twice)).getPages().map((p) => p.getRotation().angle)).toEqual([0, 90, 0]);
  });

  it('modifies in place, so document structures survive', async () => {
    const { outputs, warnings } = await run('pdf.rotate', [await makePdf('d.pdf', 1, { outline: true, title: 'Keep' })]);
    const doc = await load(outputs[0]!);
    expect(doc.catalog.get(PDFName.of('Outlines'))).toBeDefined();
    expect(doc.getTitle()).toBe('Keep');
    expect(warnings).toEqual([]);
  });
});

describe('pdf.reorder', () => {
  it('reorders and extracts', async () => {
    const pdf = await makePdf('d.pdf', 4);
    expect(await widths((await run('pdf.reorder', [pdf], { pages: '3, 1' })).outputs[0]!)).toEqual([3, 1]);
    expect(await widths((await run('pdf.reorder', [pdf], { pages: 'last-1' })).outputs[0]!)).toEqual([4, 3, 2, 1]);
  });

  it('requires a page list', async () => {
    await expect(run('pdf.reorder', [await makePdf('d.pdf', 2)], { pages: '' })).rejects.toThrow(/List the pages/);
  });

  it('reports out-of-range pages clearly', async () => {
    await expect(run('pdf.reorder', [await makePdf('d.pdf', 2)], { pages: '5' })).rejects.toThrow(/Page 5 is out of range \(document has 2 pages\)/);
  });
});

describe('pdf.delete-pages', () => {
  it('deletes the listed pages', async () => {
    const { outputs } = await run('pdf.delete-pages', [await makePdf('d.pdf', 5)], { pages: '2, 4-5, 2' });
    expect(await widths(outputs[0]!)).toEqual([1, 3]);
  });

  it('refuses to delete every page', async () => {
    await expect(run('pdf.delete-pages', [await makePdf('d.pdf', 2)], { pages: '1-2' })).rejects.toThrow(/every page/);
  });
});

describe('errors and pipelines', () => {
  it('explains unreadable files', async () => {
    const junk: StudioFile = { name: 'broken.pdf', kind: 'pdf', blob: new Blob(['%PDF-1.7 nonsense']) };
    await expect(run('pdf.rotate', [junk])).rejects.toThrow(/"broken.pdf" could not be read as a PDF/);
  });

  it('chains merge -> reorder -> split as a recipe', async () => {
    const files = [await makePdf('a.pdf', 2), await makePdf('b.pdf', 1)];
    const res = await runRecipe(
      registry,
      new InlineExecutor(registry),
      [
        { opId: 'pdf.merge', params: { fileName: 'all.pdf' } },
        { opId: 'pdf.reorder', params: { pages: 'last-1' } },
        { opId: 'pdf.split', params: { mode: 'every', pages: '' } },
      ],
      files,
    );
    expect(res.failures).toEqual([]);
    expect(res.outputs.map((o) => o.name)).toEqual(['all-p1.pdf', 'all-p2.pdf', 'all-p3.pdf']);
    expect(await widths(res.outputs[0]!)).toEqual([1]); // b's page 1, now first
  });
});
