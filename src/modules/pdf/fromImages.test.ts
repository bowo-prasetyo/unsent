import { readFileSync } from 'node:fs';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { executeInline } from '../../core/executor';
import type { StudioFile } from '../../core/types';
import { createRegistry } from '..';
import { injectMetadata, extractMetadata } from '../image/jpegMetadata';
import { minimalExifTiff, pngChunk } from '../image/stripMetadata';
import { PAGE_SIZES, POINTS_PER_PIXEL } from './imageLayout';

const registry = createRegistry();
const signal = new AbortController().signal;
const run = (inputs: StudioFile[], params = {}) => executeInline(registry, 'pdf.from-images', inputs, params, signal);
const file = (name: string, kind: StudioFile['kind'], bytes: Uint8Array): StudioFile => ({ name, kind, blob: new Blob([bytes as Uint8Array<ArrayBuffer>]) });
const load = async (f: StudioFile) => PDFDocument.load(new Uint8Array(await f.blob.arrayBuffer()));
const sizes = async (f: StudioFile) => (await load(f)).getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);

/** A real RGBA PNG of the given size; `alpha` sets every pixel's opacity. */
function png(width: number, height: number, alpha = 255): Uint8Array {
  const row = [0, ...Array.from({ length: width }, () => [200, 100, 50, alpha]).flat()];
  const raw = new Uint8Array(Array.from({ length: height }, () => row).flat());
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, width);
  new DataView(ihdr.buffer).setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlibSync(raw)), pngChunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const camera = new Uint8Array(readFileSync(new URL('../../../test/corpus/camera/canon-ixus.jpg', import.meta.url)));
/** The same photo tagged "rotate 90° clockwise to display", as phones store portrait shots. */
function rotated(jpeg: Uint8Array, orientation: number): Uint8Array {
  const tiff = minimalExifTiff(orientation);
  const payload = [...new TextEncoder().encode('Exif\0\0'), ...tiff];
  const exif = new Uint8Array([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload]);
  return injectMetadata(jpeg, { exif, icc: extractMetadata(jpeg).icc });
}

/** The first page's content stream, decompressed. */
async function pageContent(f: StudioFile): Promise<string> {
  const page = (await load(f)).getPage(0);
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map((r) => page.doc.context.lookup(r)) : [contents];
  return streams.map((s) => new TextDecoder().decode(decodePDFRawStream(s as PDFRawStream).decode())).join('\n');
}

describe('pdf.from-images', () => {
  it('makes one page per image, in order, on A4 by default', async () => {
    const { outputs, warnings } = await run([file('a.jpg', 'jpeg', camera), file('b.png', 'png', png(30, 10))]);
    expect(outputs).toHaveLength(1);
    expect(outputs[0]!.name).toBe('images.pdf');
    expect(outputs[0]!.kind).toBe('pdf');
    const [aw, ah] = PAGE_SIZES.a4.map(Math.round) as [number, number];
    // Both images are wider than tall, so both pages are landscape A4.
    expect(await sizes(outputs[0]!)).toEqual([
      [ah, aw],
      [ah, aw],
    ]);
    expect(warnings).toEqual([]);
  });

  it('embeds JPEG photos byte for byte, without re-compressing them', async () => {
    const { outputs } = await run([file('a.jpg', 'jpeg', camera)], { pageSize: 'image' });
    const doc = await load(outputs[0]!);
    const images = doc.context.enumerateIndirectObjects().map(([, o]) => o).filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'));
    expect(images).toHaveLength(1);
    expect(images[0]!.dict.get(PDFName.of('Filter'))).toBe(PDFName.of('DCTDecode'));
    expect(Buffer.from(images[0]!.contents).equals(Buffer.from(camera))).toBe(true);
  });

  it('draws sideways phone photos upright from their Exif orientation', async () => {
    const photo = rotated(camera, 6);
    const { outputs } = await run([file('portrait.jpg', 'jpeg', photo)], { pageSize: 'image' });
    const page = (await load(outputs[0]!)).getPage(0);
    // canon-ixus.jpg is stored 640×480; upright it is 480 wide and 640 tall.
    expect([page.getWidth(), page.getHeight()]).toEqual([480 * POINTS_PER_PIXEL, 640 * POINTS_PER_PIXEL]);
    // Drawn with a 90° turn: the stored top row runs down the right-hand side of the page.
    expect(await pageContent(outputs[0]!)).toContain('0 -480 360 0 0 480 cm');
    // And on a page size with automatic orientation, the page is portrait.
    const a4 = await run([file('portrait.jpg', 'jpeg', photo)], { pageSize: 'a4', orientation: 'auto' });
    expect(await sizes(a4.outputs[0]!)).toEqual([PAGE_SIZES.a4.map(Math.round)]);
  });

  it('keeps PNG transparency and sizes pages to the image when asked', async () => {
    const { outputs } = await run([file('logo.png', 'png', png(40, 20, 128))], { pageSize: 'image', fileName: 'logo' });
    expect(outputs[0]!.name).toBe('logo.pdf');
    expect(await sizes(outputs[0]!)).toEqual([[30, 15]]);
    const doc = await load(outputs[0]!);
    const withMask = doc.context.enumerateIndirectObjects().some(([, o]) => o instanceof PDFRawStream && o.dict.has(PDFName.of('SMask')));
    expect(withMask).toBe(true);
  });

  it('honours forced orientation and US Letter', async () => {
    const { outputs } = await run([file('a.png', 'png', png(30, 10))], { pageSize: 'letter', orientation: 'portrait', margin: 'large' });
    expect(await sizes(outputs[0]!)).toEqual([[612, 792]]);
  });

  it('explains that other formats need a browser when run outside one', async () => {
    await expect(run([file('a.webp', 'webp', new Uint8Array([1, 2, 3]))])).rejects.toThrow(/needs a browser/);
  });

  it('is offered for any mix of images, and type-checks into PDF steps', () => {
    const ops = registry.operationsFor(['jpeg', 'png', 'webp']).map((o) => o.id);
    expect(ops).toContain('pdf.from-images');
    expect(registry.operationsFor(['pdf']).map((o) => o.id)).not.toContain('pdf.from-images');
  });
});

describe('pdf.combine', () => {
  const combine = (inputs: StudioFile[], params = {}) => executeInline(registry, 'pdf.combine', inputs, params, signal);
  const pdfOf = async (name: string, sizes: [number, number][], title?: string) => {
    const doc = await PDFDocument.create();
    for (const s of sizes) doc.addPage(s);
    if (title) doc.setTitle(title);
    return file(name, 'pdf', await doc.save());
  };

  it('keeps PDF pages as they are and adds images as pages, in the order given', async () => {
    const a = await pdfOf('a.pdf', [[300, 500], [301, 500]], 'Report');
    const b = await pdfOf('b.pdf', [[400, 500]]);
    const { outputs, warnings } = await combine([file('cover.png', 'png', png(10, 20)), a, file('scan.jpg', 'jpeg', camera), b]);
    expect(outputs[0]!.name).toBe('combined.pdf');
    const doc = await load(outputs[0]!);
    const sizes = doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
    // Image pages take the first PDF's page size (300×500), turned to suit each image.
    expect(sizes).toEqual([
      [300, 500],
      [300, 500],
      [301, 500],
      [500, 300],
      [400, 500],
    ]);
    expect(doc.getTitle()).toBe('Report');
    expect(warnings).toEqual([]);
  });

  it('uses the chosen page size for images instead', async () => {
    const a = await pdfOf('a.pdf', [[300, 500]]);
    const { outputs } = await combine([a, file('b.png', 'png', png(10, 20))], { pageSize: 'letter' });
    expect(await sizes(outputs[0]!)).toEqual([
      [300, 500],
      [612, 792],
    ]);
  });

  it('is suggested only for a mix of PDFs and images', () => {
    const ids = (kinds: Parameters<typeof registry.operationsFor>[0]) => registry.operationsFor(kinds).map((o) => o.id);
    expect(ids(['pdf', 'jpeg'])[0]).toBe('pdf.combine');
    expect(ids(['pdf', 'pdf'])).not.toContain('pdf.combine');
    expect(ids(['jpeg', 'png'])).not.toContain('pdf.combine');
  });
});
