import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createRegistry } from '../modules';
import { zipDirectory } from './detect';
import { assess, deviceBudget, estimateInvocation, formatBytesShort, type InputInfo } from './memory';
import { defaultParams } from './params';

const MB = 1024 * 1024;
const GB = 1024 * MB;
const registry = createRegistry();
const step = (opId: string, params = {}) => ({ opId, params: { ...defaultParams(registry.require(opId).params), ...params } });
const photo = (name: string, w: number, h: number, size = 5 * MB): InputInfo => ({ name, kind: 'jpeg', size, width: w, height: h, pixels: w * h });

describe('deviceBudget', () => {
  it('uses a quarter of reported RAM, capped by the JS heap limit', () => {
    expect(deviceBudget({ deviceMemory: 8 }).bytes).toBe(2 * GB);
    expect(deviceBudget({ deviceMemory: 8, jsHeapSizeLimit: 2 * GB }).bytes).toBe(1.5 * GB);
    expect(deviceBudget({ deviceMemory: 0.5 }).bytes).toBe(128 * MB);
  });
  it('assumes conservatively when the browser does not say, and knows iOS canvas limits', () => {
    expect(deviceBudget({ userAgent: 'Mozilla/5.0 (Macintosh) Firefox/140' })).toEqual({ bytes: 2 * GB, basis: 'assumed', maxCanvasPixels: 268_435_456 });
    const iphone = deviceBudget({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)' });
    expect(iphone).toEqual({ bytes: 1 * GB, basis: 'assumed', maxCanvasPixels: 16_777_216 });
    // iPadOS reports itself as a Mac, but has touch points.
    expect(deviceBudget({ platform: 'MacIntel', maxTouchPoints: 5 }).maxCanvasPixels).toBe(16_777_216);
  });
});

describe('estimates', () => {
  it('images: decoded pixels dominate', () => {
    expect(estimateInvocation(registry.require('image.resize'), [photo('a.jpg', 4000, 3000)], {})).toBe(4000 * 3000 * 16 + 10 * MB);
    // Without dimensions, assume 20× the compressed size.
    expect(estimateInvocation(registry.require('image.resize'), [{ name: 'x', kind: 'jpeg', size: MB }], {})).toBe(20 * MB);
  });
  it('streamed hashing is constant; archives use their uncompressed size', () => {
    const huge: InputInfo = { name: 'disk.img', kind: 'unknown', size: 20 * GB };
    expect(estimateInvocation(registry.require('file.hash'), [huge], {})).toBe(32 * MB);
    expect(estimateInvocation(registry.require('archive.extract'), [{ name: 'a.zip', kind: 'zip', size: MB, uncompressed: 500 * MB }], {})).toBe(501 * MB);
  });
});

describe('assess', () => {
  const budget = { bytes: 2 * GB, basis: 'device' as const, maxCanvasPixels: 268_435_456 };

  it('is ok for ordinary jobs', () => {
    const a = assess(registry, [step('image.resize')], [photo('a.jpg', 4000, 3000), photo('b.jpg', 4000, 3000)], budget, 4);
    expect(a).toMatchObject({ level: 'ok', concurrency: 4 });
  });

  it('runs fewer files at once when parallel work would not fit', () => {
    // 12 × 48 MP photos: ~770 MB each, so only 2 fit in 2 GB at a time.
    const photos = Array.from({ length: 12 }, (_, i) => photo(`p${i}.jpg`, 8000, 6000));
    const a = assess(registry, [step('image.compress')], photos, budget, 4);
    expect(a.concurrency).toBe(2);
    expect(a.level).toBe('caution');
    expect(a.peak).toBeLessThanOrEqual(budget.bytes);
  });

  it('flags a single file that cannot fit even alone', () => {
    const a = assess(registry, [step('image.resize')], [photo('pano.jpg', 20000, 10000)], budget, 4);
    expect(a).toMatchObject({ level: 'high', concurrency: 1, largest: { name: 'pano.jpg' } });
  });

  it('flags images larger than the canvas allows (e.g. on iPhone)', () => {
    const ios = { bytes: 1 * GB, basis: 'assumed' as const, maxCanvasPixels: 16_777_216 };
    const a = assess(registry, [step('image.resize')], [photo('big.jpg', 6000, 4000)], ios, 4);
    expect(a.level).toBe('high');
    expect(a.canvasTooLarge.map((i) => i.name)).toEqual(['big.jpg']);
    // Lossless metadata removal never decodes, so it is not affected.
    expect(assess(registry, [step('image.strip-metadata')], [photo('big.jpg', 6000, 4000)], ios, 4).canvasTooLarge).toEqual([]);
  });

  it('assesses all-at-once operations on the total', () => {
    const pdfs = Array.from({ length: 10 }, (_, i): InputInfo => ({ name: `${i}.pdf`, kind: 'pdf', size: 100 * MB }));
    const a = assess(registry, [step('pdf.merge')], pdfs, budget, 4);
    expect(a).toMatchObject({ level: 'high', largest: { name: '10 files together', bytes: 3000 * MB } });
  });
});

describe('zipDirectory', () => {
  it('sums uncompressed sizes from the end of the file', async () => {
    const zip = zipSync({ 'a.txt': [strToU8('x'.repeat(10_000)), { level: 9 }], 'b/c.txt': strToU8('hello') });
    expect(await zipDirectory(new Blob([zip]))).toEqual({ names: ['a.txt', 'b/c.txt'], uncompressed: 10_005 });
  });
});

it('formats sizes for messages', () => {
  expect(formatBytesShort(1.5 * GB)).toBe('1.5 GB');
  expect(formatBytesShort(300 * MB)).toBe('300 MB');
});
