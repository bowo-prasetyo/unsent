/**
 * Prepares a TrueType font for pdf-lib's subsetting (fontkit).
 *
 * A font's glyph table (glyf) may store outlines of odd lengths when its
 * index (loca) uses the long format, as Noto's do. fontkit's subsets copy
 * each outline as stored, then choose the short index format, which can
 * only count even offsets: every outline after an odd-length one is then
 * read from the wrong place, and its letter disappears from the PDF. Here
 * every outline is padded to a multiple of four bytes, as the OpenType
 * specification recommends, so any subset's offsets are even. A font that
 * needs no padding is returned as it is.
 */
export function padGlyphs(font: Uint8Array): Uint8Array {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const numTables = view.getUint16(4);
  const tables = new Map<string, { offset: number; length: number }>();
  const order: string[] = [];
  for (let i = 0; i < numTables; i++) {
    const at = 12 + i * 16;
    const tag = String.fromCharCode(font[at]!, font[at + 1]!, font[at + 2]!, font[at + 3]!);
    tables.set(tag, { offset: view.getUint32(at + 8), length: view.getUint32(at + 12) });
    order.push(tag);
  }
  const head = tables.get('head');
  const maxp = tables.get('maxp');
  const loca = tables.get('loca');
  const glyf = tables.get('glyf');
  if (!head || !maxp || !loca || !glyf) return font; // Not TrueType outlines (e.g. CFF): nothing to do.

  const long = view.getInt16(head.offset + 50) === 1;
  const count = view.getUint16(maxp.offset + 4);
  const offsets = Array.from({ length: count + 1 }, (_, i) => (long ? view.getUint32(loca.offset + i * 4) : view.getUint16(loca.offset + i * 2) * 2));
  if (offsets.every((o) => o % 4 === 0)) return font;

  // The new glyph table, each outline padded to four bytes, and its long-format index.
  const padded = offsets.slice(0, -1).map((o, i) => (offsets[i + 1]! - o + 3) & ~3);
  const glyfLength = padded.reduce((a, b) => a + b, 0);
  const newGlyf = new Uint8Array(glyfLength);
  const newLoca = new Uint8Array((count + 1) * 4);
  const locaView = new DataView(newLoca.buffer);
  let pos = 0;
  for (let i = 0; i < count; i++) {
    locaView.setUint32(i * 4, pos);
    newGlyf.set(font.subarray(glyf.offset + offsets[i]!, glyf.offset + offsets[i + 1]!), pos);
    pos += padded[i]!;
  }
  locaView.setUint32(count * 4, pos);

  const data = new Map<string, Uint8Array>(order.map((tag) => [tag, font.subarray(tables.get(tag)!.offset, tables.get(tag)!.offset + tables.get(tag)!.length)]));
  data.set('glyf', newGlyf);
  data.set('loca', newLoca);
  const newHead = data.get('head')!.slice();
  new DataView(newHead.buffer).setInt16(50, 1); // indexToLocFormat: long
  new DataView(newHead.buffer).setUint32(8, 0); // checkSumAdjustment, no longer valid (readers don't check it)
  data.set('head', newHead);

  const headerLength = 12 + numTables * 16;
  const total = order.reduce((n, tag) => n + ((data.get(tag)!.length + 3) & ~3), headerLength);
  const out = new Uint8Array(total);
  const outView = new DataView(out.buffer);
  out.set(font.subarray(0, 12));
  let offset = headerLength;
  order.forEach((tag, i) => {
    const bytes = data.get(tag)!;
    const at = 12 + i * 16;
    out.set(font.subarray(at, at + 4), at);
    outView.setUint32(at + 4, checksum(bytes));
    outView.setUint32(at + 8, offset);
    outView.setUint32(at + 12, bytes.length);
    out.set(bytes, offset);
    offset += (bytes.length + 3) & ~3;
  });
  return out;
}

function checksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    sum = (sum + (((bytes[i]! << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0)) >>> 0)) >>> 0;
  }
  return sum;
}
