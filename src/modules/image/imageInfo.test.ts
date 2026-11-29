import { describe, expect, it } from 'vitest';
import { readImageSize } from './imageInfo';

const pad = (xs: number[], n = 40) => new Uint8Array([...xs, ...new Array(Math.max(0, n - xs.length)).fill(0)]);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

describe('readImageSize', () => {
  it('PNG', () => {
    expect(readImageSize(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, ...ascii('IHDR'), 0, 0, 1, 0, 0, 0, 0, 200]))).toEqual({ width: 256, height: 200 });
  });
  it('GIF', () => {
    expect(readImageSize(pad([...ascii('GIF89a'), 10, 0, 20, 0]))).toEqual({ width: 10, height: 20 });
  });
  it('BMP (top-down height is negative)', () => {
    const b = pad([...ascii('BM')]);
    new DataView(b.buffer).setInt32(18, 640, true);
    new DataView(b.buffer).setInt32(22, -480, true);
    expect(readImageSize(b)).toEqual({ width: 640, height: 480 });
  });
  it('JPEG (skips segments to SOF)', () => {
    expect(readImageSize(pad([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 11, 8, 0x01, 0x2c, 0x02, 0x58]))).toEqual({ width: 600, height: 300 });
  });
  it('WebP VP8X', () => {
    expect(readImageSize(pad([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8X'), 10, 0, 0, 0, 0, 0, 0, 0, 0x7f, 0x07, 0, 0x37, 0x04, 0]))).toEqual({ width: 1920, height: 1080 });
  });
  it('unknown data', () => {
    expect(readImageSize(new Uint8Array(40))).toBeNull();
  });
});
