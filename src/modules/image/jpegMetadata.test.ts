import { describe, expect, it } from 'vitest';
import { extractMetadata, injectMetadata, readOrientation, readSegments } from './jpegMetadata';

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const segment = (marker: number, payload: number[]) => {
  const len = payload.length + 2;
  return [0xff, marker, len >> 8, len & 0xff, ...payload];
};

/** Minimal big-endian Exif APP1 with one IFD0 entry: Orientation. */
const exif = (orientation: number, little = false) => {
  const u16 = (n: number) => (little ? [n & 0xff, n >> 8] : [n >> 8, n & 0xff]);
  const u32 = (n: number) => (little ? [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24] : [n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]);
  const tiff = [...(little ? ascii('II') : ascii('MM')), ...u16(42), ...u32(8), ...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0, ...u32(0)];
  return segment(0xe1, [...ascii('Exif'), 0, 0, ...tiff]);
};
const icc = segment(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1, 9, 9, 9]);
const app0 = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const dqt = segment(0xdb, [0, 1, 2, 3]);
const scan = [0xff, 0xda, 0, 2, 0x12, 0x34, 0xff, 0xd9];
const jpeg = (...parts: number[][]) => new Uint8Array([0xff, 0xd8, ...parts.flat()]);

describe('jpeg metadata', () => {
  it('extracts Exif and ICC and resets orientation', () => {
    const src = jpeg(app0, exif(6), icc, dqt, scan);
    expect(readOrientation(new Uint8Array(exif(6)))).toBe(6);
    const meta = extractMetadata(src);
    expect(readOrientation(meta.exif!)).toBe(1);
    expect(meta.icc).toHaveLength(1);
    // source untouched
    expect(readOrientation(readSegments(src)[1]!.bytes)).toBe(6);
  });

  it('handles little-endian Exif', () => {
    expect(readOrientation(extractMetadata(jpeg(exif(8, true), scan)).exif!)).toBe(1);
  });

  it('injects after APP0 and replaces existing metadata', () => {
    const canvasOutput = jpeg(app0, icc, dqt, scan);
    const meta = extractMetadata(jpeg(exif(3), icc, scan));
    const out = injectMetadata(canvasOutput, meta);
    expect(readSegments(out).map((s) => s.marker.toString(16))).toEqual(['e0', 'e1', 'e2', 'db']);
    expect([...out.slice(-scan.length)]).toEqual(scan);
    expect(out.length).toBe(canvasOutput.length + exif(3).length);
  });

  it('inserts right after SOI when there is no APP0', () => {
    const out = injectMetadata(jpeg(dqt, scan), { exif: new Uint8Array(exif(1)), icc: [] });
    expect(readSegments(out).map((s) => s.marker)).toEqual([0xe1, 0xdb]);
  });

  it('rejects non-JPEG input', () => {
    expect(() => readSegments(new Uint8Array([1, 2, 3, 4]))).toThrow(/Not a JPEG/);
  });
});
