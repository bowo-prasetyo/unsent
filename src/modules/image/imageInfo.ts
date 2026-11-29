/**
 * Image dimensions read from file headers, without decoding pixels. Works on
 * images far larger than a canvas could hold, and outside the browser.
 */

export interface ImageSize {
  width: number;
  height: number;
}

const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

export function readImageSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 24) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // PNG: IHDR is always the first chunk.
  if (v.getUint32(0) === 0x89504e47 && ascii(bytes, 12, 4) === 'IHDR') {
    return { width: v.getUint32(16), height: v.getUint32(20) };
  }
  if (ascii(bytes, 0, 3) === 'GIF') return { width: v.getUint16(6, true), height: v.getUint16(8, true) };
  if (ascii(bytes, 0, 2) === 'BM' && bytes.length >= 26) {
    return { width: Math.abs(v.getInt32(18, true)), height: Math.abs(v.getInt32(22, true)) };
  }
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP' && bytes.length >= 30) {
    const chunk = ascii(bytes, 12, 4);
    if (chunk === 'VP8 ') return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
    if (chunk === 'VP8L') {
      const bits = v.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8X') {
      const w = bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16);
      const h = bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16);
      return { width: w + 1, height: h + 1 };
    }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    // Walk JPEG segments to the first start-of-frame marker.
    let o = 2;
    while (o + 9 < bytes.length) {
      if (bytes[o] !== 0xff) return null;
      const marker = bytes[o + 1]!;
      if (marker === 0xff) {
        o++;
        continue;
      }
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) return { width: v.getUint16(o + 7), height: v.getUint16(o + 5) };
      o += 2 + v.getUint16(o + 2);
    }
    return null;
  }
  // AVIF/HEIF: the 'ispe' property box holds width and height.
  if (ascii(bytes, 4, 4) === 'ftyp') {
    const at = ascii(bytes, 0, Math.min(bytes.length, 4096)).indexOf('ispe');
    if (at > 0 && at + 16 <= bytes.length) return { width: v.getUint32(at + 8), height: v.getUint32(at + 12) };
  }
  return null;
}
