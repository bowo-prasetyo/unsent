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
  if (ascii(bytes, 4, 4) === 'ftyp') return readHeifSize(bytes);
  return null;
}

interface Box {
  type: string;
  /** Where the box's content starts (after size and type). */
  start: number;
  end: number;
}

/** The boxes in bytes[from, to). Stops at a box that runs past the data (a header slice). */
function boxes(bytes: Uint8Array, from: number, to: number): Box[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Box[] = [];
  let o = from;
  while (o + 8 <= to) {
    let size = v.getUint32(o);
    let header = 8;
    if (size === 1) {
      if (o + 16 > to) break;
      size = Number(v.getBigUint64(o + 8));
      header = 16;
    } else if (size === 0) {
      size = to - o;
    }
    if (size < header) break;
    out.push({ type: ascii(bytes, o + 4, 4), start: o + header, end: Math.min(o + size, to) });
    o += size;
  }
  return out;
}

/**
 * AVIF and HEIC: the size of the primary image. HEIF stores it as properties
 * of an item: 'ispe' (the coded size) and 'clap' (a crop to the visible
 * area). iPhone photos are grids of tiles, each tile with its own 'ispe', so
 * the properties are looked up for the primary item ('pitm') through the
 * property associations ('ipma'), not taken from the first box found.
 */
function readHeifSize(bytes: Uint8Array): ImageSize | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const meta = boxes(bytes, 0, bytes.length).find((b) => b.type === 'meta');
  if (!meta) return null;
  const inMeta = boxes(bytes, meta.start + 4, meta.end); // FullBox: version and flags first
  const pitm = inMeta.find((b) => b.type === 'pitm');
  const iprp = inMeta.find((b) => b.type === 'iprp');
  if (!pitm || !iprp) return null;
  const primary = bytes[pitm.start] === 0 ? v.getUint16(pitm.start + 4) : v.getUint32(pitm.start + 4);
  const inIprp = boxes(bytes, iprp.start, iprp.end);
  const ipco = inIprp.find((b) => b.type === 'ipco');
  const ipma = inIprp.find((b) => b.type === 'ipma');
  if (!ipco || !ipma) return null;
  const properties = boxes(bytes, ipco.start, ipco.end);

  // ipma: for each item, the 1-based indices of its properties in ipco.
  const version = bytes[ipma.start]!;
  const wideIndex = (bytes[ipma.start + 3]! & 1) === 1;
  let o = ipma.start + 4;
  const entries = v.getUint32(o);
  o += 4;
  let mine: Box[] = [];
  for (let e = 0; e < entries && o < ipma.end; e++) {
    const item = version < 1 ? v.getUint16(o) : v.getUint32(o);
    o += version < 1 ? 2 : 4;
    const count = bytes[o]!;
    o += 1;
    const found: Box[] = [];
    for (let a = 0; a < count; a++) {
      const index = wideIndex ? v.getUint16(o) & 0x7fff : bytes[o]! & 0x7f;
      o += wideIndex ? 2 : 1;
      const prop = properties[index - 1];
      if (prop) found.push(prop);
    }
    if (item === primary) mine = found;
  }

  const ispe = mine.find((b) => b.type === 'ispe');
  if (!ispe || ispe.start + 12 > bytes.length) return null;
  let width = v.getUint32(ispe.start + 4);
  let height = v.getUint32(ispe.start + 8);
  const clap = mine.find((b) => b.type === 'clap');
  if (clap && clap.start + 16 <= bytes.length) {
    const wn = v.getUint32(clap.start);
    const wd = v.getUint32(clap.start + 4);
    const hn = v.getUint32(clap.start + 8);
    const hd = v.getUint32(clap.start + 12);
    if (wd > 0 && hd > 0) {
      width = Math.round(wn / wd);
      height = Math.round(hn / hd);
    }
  }
  return width > 0 && height > 0 ? { width, height } : null;
}
