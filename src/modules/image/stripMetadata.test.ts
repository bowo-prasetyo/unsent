import { describe, expect, it } from 'vitest';
import { injectMetadata, isExif, readOrientation, readSegments } from './jpegMetadata';
import { minimalExifTiff, pngChunk, stripJpeg, stripPng, stripWebp } from './stripMetadata';

const enc = (s: string) => new TextEncoder().encode(s);
const u16 = (n: number) => [n >> 8, n & 0xff];
const u32 = (n: number) => [n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];

/** Big-endian TIFF with Make, Orientation and a GPS IFD pointer. */
function richTiff(orientation: number): Uint8Array {
  const make = [...enc('Cam\0')];
  return new Uint8Array([0x4d, 0x4d, ...u16(42), ...u32(8), ...u16(3), ...u16(0x010f), ...u16(2), ...u32(4), ...make, ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0, ...u16(0x8825), ...u16(4), ...u32(1), ...u32(0), ...u32(0)]);
}
const segment = (marker: number, payload: Uint8Array | number[]) => new Uint8Array([0xff, marker, ...u16(payload.length + 2), ...payload]);
const opts = { keepOrientation: true, keepColorProfile: true };

describe('stripJpeg', () => {
  const app0 = segment(0xe0, [...enc('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const icc = segment(0xe2, [...enc('ICC_PROFILE\0'), 1, 1, 9, 9]);
  const xmp = segment(0xe1, [...enc('http://ns.adobe.com/xap/1.0/\0'), ...enc('<x:xmpmeta/>')]);
  const iptc = segment(0xed, [...enc('Photoshop 3.0\0'), 1, 2]);
  const comment = segment(0xfe, [...enc('shot at home')]);
  const adobe = segment(0xee, [...enc('Adobe'), 0, 100, 0, 0, 0, 0, 1]);
  const dqt = segment(0xdb, [0, 1, 2, 3]);
  const scan = [0xff, 0xda, 0, 2, 0x12, 0x34, 0x56, 0xff, 0xd9];
  const build = (orientation: number) =>
    injectMetadata(new Uint8Array([0xff, 0xd8, ...app0, ...xmp, ...iptc, ...comment, ...adobe, ...icc, ...dqt, ...scan]), {
      exif: segment(0xe1, [...enc('Exif\0\0'), ...richTiff(orientation)]),
      icc: [icc], // injectMetadata replaces ICC segments, so pass the profile through
    });

  it('removes EXIF, XMP, IPTC and comments, keeps what decoding needs, and leaves the image data untouched', () => {
    const src = build(1);
    const { bytes, removed } = stripJpeg(src, opts);
    expect(removed.sort()).toEqual(['EXIF data', 'GPS location', 'IPTC/Photoshop data', 'XMP metadata', 'camera details', 'comments']);
    // Source order is kept (the fixture builder put ICC right after APP0).
    expect(readSegments(bytes).map((s) => s.marker.toString(16))).toEqual(['e0', 'e2', 'ee', 'db']);
    expect([...bytes.slice(-scan.length)]).toEqual(scan);
  });

  it('keeps orientation as a minimal EXIF block with nothing else in it', () => {
    const { bytes } = stripJpeg(build(6), opts);
    const exif = readSegments(bytes).find(isExif)!;
    expect(readOrientation(exif.bytes)).toBe(6);
    expect(exif.bytes.length).toBe(4 + 6 + minimalExifTiff(6).length);
    expect(new TextDecoder().decode(exif.bytes)).not.toContain('Cam');
  });

  it('can drop orientation and colour profile on request', () => {
    const { bytes, removed } = stripJpeg(build(6), { keepOrientation: false, keepColorProfile: false });
    expect(readSegments(bytes).map((s) => s.marker.toString(16))).toEqual(['e0', 'ee', 'db']);
    expect(removed).toContain('colour profile');
  });

  it('returns the input unchanged when there is nothing to remove', () => {
    const clean = new Uint8Array([0xff, 0xd8, ...app0, ...dqt, ...scan]);
    expect(stripJpeg(clean, opts)).toEqual({ bytes: clean, removed: [] });
  });
});

describe('stripPng', () => {
  const ihdr = pngChunk('IHDR', new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]));
  const idat = pngChunk('IDAT', new Uint8Array([1, 2, 3]));
  const iend = pngChunk('IEND', new Uint8Array());
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const types = (png: Uint8Array) => {
    const out: string[] = [];
    const v = new DataView(png.buffer, png.byteOffset);
    for (let o = 8; o < png.length; ) {
      const len = v.getUint32(o);
      out.push(String.fromCharCode(...png.subarray(o + 4, o + 8)));
      o += 12 + len;
    }
    return out;
  };
  const concat = (...parts: Uint8Array[]) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  };

  it('removes text, time, EXIF and private chunks; keeps colour and image chunks', () => {
    const src = concat(
      sig,
      ihdr,
      pngChunk('iCCP', enc('sRGB\0\0abc')),
      pngChunk('pHYs', new Uint8Array(9)),
      pngChunk('tEXt', enc('Author\0Ana')),
      pngChunk('iTXt', enc('XML:com.adobe.xmp\0\0\0\0\0<x/>')),
      pngChunk('tIME', new Uint8Array(7)),
      pngChunk('eXIf', richTiff(6)),
      pngChunk('caBX', new Uint8Array(4)),
      idat,
      iend,
    );
    const { bytes, removed } = stripPng(src, opts);
    expect(types(bytes)).toEqual(['IHDR', 'iCCP', 'pHYs', 'eXIf', 'IDAT', 'IEND']);
    expect(removed.sort()).toEqual(['EXIF data', 'GPS location', 'XMP metadata', 'camera details', 'modification time', 'other metadata chunks', 'text comments']);
    // The re-written eXIf chunk has a valid CRC and only the orientation.
    const exif = bytes.subarray(8 + ihdr.length + 21 + 21, 8 + ihdr.length + 21 + 21 + 12 + 26);
    expect(exif).toEqual(pngChunk('eXIf', minimalExifTiff(6)));
  });
});

describe('stripWebp', () => {
  const chunk = (fourcc: string, data: number[]) => {
    const pad = data.length & 1 ? [0] : [];
    return [...enc(fourcc), data.length & 0xff, (data.length >> 8) & 0xff, 0, 0, ...data, ...pad];
  };
  const webp = (...chunks: number[][]) => {
    const body = chunks.flat();
    const size = 4 + body.length;
    return new Uint8Array([...enc('RIFF'), size & 0xff, (size >> 8) & 0xff, 0, 0, ...enc('WEBP'), ...body]);
  };

  it('removes EXIF and XMP chunks, fixes the feature flags and the RIFF size', () => {
    const src = webp(chunk('VP8X', [0x2c, 0, 0, 0, 1, 0, 0, 1, 0, 0]), chunk('ICCP', [1, 2, 3]), chunk('VP8L', [5, 6, 7, 8]), chunk('EXIF', [...richTiff(1)]), chunk('XMP ', [...enc('<x/>')]));
    const { bytes, removed } = stripWebp(src, opts);
    expect(removed.sort()).toEqual(['EXIF data', 'GPS location', 'XMP metadata', 'camera details']);
    const fourccs: string[] = [];
    const v = new DataView(bytes.buffer);
    for (let o = 12; o < bytes.length; ) {
      fourccs.push(String.fromCharCode(...bytes.subarray(o, o + 4)));
      const size = v.getUint32(o + 4, true);
      o += 8 + size + (size & 1);
    }
    expect(fourccs).toEqual(['VP8X', 'ICCP', 'VP8L']);
    expect(bytes[20]).toBe(0x20); // only the ICC flag remains
    expect(v.getUint32(4, true)).toBe(bytes.length - 8);
  });
});

describe('JFIF thumbnails', () => {
  const sos = [0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0x12, 0x34, 0xff, 0xd9];
  const jfif = (thumb: number[]) => {
    const payload = [0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 0, 0, 72, 0, 72, thumb.length ? 1 : 0, thumb.length ? 1 : 0, ...thumb];
    return [0xff, 0xe0, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
  };
  const jpeg = (...segs: number[][]) => new Uint8Array([0xff, 0xd8, ...segs.flat(), ...sos]);

  it('keeps JFIF but drops a thumbnail inside it', () => {
    const { bytes, removed } = stripJpeg(jpeg(jfif([255, 0, 0])), { keepOrientation: true, keepColorProfile: true });
    expect(removed).toEqual(['embedded thumbnail']);
    expect([...bytes]).toEqual([...jpeg(jfif([]))]);
  });

  it('leaves plain JFIF alone', () => {
    const input = jpeg(jfif([]));
    expect(stripJpeg(input, { keepOrientation: true, keepColorProfile: true })).toEqual({ bytes: input, removed: [] });
  });

  it('drops a JFXX thumbnail extension', () => {
    const jfxx = [0xff, 0xe0, 0, 10, 0x4a, 0x46, 0x58, 0x58, 0, 0x10, 0xff, 0xd8];
    const { bytes, removed } = stripJpeg(jpeg(jfif([]), jfxx), { keepOrientation: true, keepColorProfile: true });
    expect(removed).toEqual(['embedded thumbnail']);
    expect([...bytes]).toEqual([...jpeg(jfif([]))]);
  });
});
