import { tm } from '../../i18n/messages';
/**
 * Carry EXIF and ICC metadata across a canvas re-encode.
 *
 * Canvas encoding throws away every metadata segment. For JPEG -> JPEG we
 * lift the APP1 (Exif) and APP2 (ICC profile) segments out of the source and
 * splice them into the output. The Exif orientation tag is reset to 1
 * because the pixels have already been rotated upright during decoding.
 */

const SOI = 0xd8;
const SOS = 0xda;
const EOI = 0xd9;
const APP0 = 0xe0;
const APP1 = 0xe1;
const APP2 = 0xe2;

export interface JpegSegment {
  marker: number;
  /** Full segment bytes, including the 0xFF marker and the length field. */
  bytes: Uint8Array;
}

const startsWithAscii = (bytes: Uint8Array, offset: number, text: string): boolean =>
  [...text].every((c, i) => bytes[offset + i] === c.charCodeAt(0));

/** Walk the header segments of a JPEG, stopping at the start of scan. */
export function readSegments(jpeg: Uint8Array): JpegSegment[] {
  if (jpeg[0] !== 0xff || jpeg[1] !== SOI) throw new Error(tm('tools.code.jpegMetadata.jpegFile', 'Not a JPEG file'));
  const segments: JpegSegment[] = [];
  let offset = 2;
  while (offset + 4 <= jpeg.length) {
    if (jpeg[offset] !== 0xff) break;
    const marker = jpeg[offset + 1]!;
    if (marker === 0xff) {
      offset++; // fill byte
      continue;
    }
    if (marker === SOS || marker === EOI) break;
    const length = (jpeg[offset + 2]! << 8) | jpeg[offset + 3]!;
    if (length < 2 || offset + 2 + length > jpeg.length) break;
    segments.push({ marker, bytes: jpeg.subarray(offset, offset + 2 + length) });
    offset += 2 + length;
  }
  return segments;
}

export const isExif = (s: JpegSegment): boolean => s.marker === APP1 && startsWithAscii(s.bytes, 4, 'Exif\0\0');
export const isIcc = (s: JpegSegment): boolean => s.marker === APP2 && startsWithAscii(s.bytes, 4, 'ICC_PROFILE\0');

export interface JpegMetadata {
  exif?: Uint8Array;
  icc: Uint8Array[];
}

export function extractMetadata(jpeg: Uint8Array): JpegMetadata {
  const segments = readSegments(jpeg);
  const exif = segments.find(isExif);
  return {
    exif: exif ? dropExifThumbnail(resetOrientation(exif.bytes.slice())) : undefined,
    icc: segments.filter(isIcc).map((s) => s.bytes.slice()),
  };
}

export const hasMetadata = (m: JpegMetadata): boolean => m.exif !== undefined || m.icc.length > 0;

/**
 * Insert metadata segments into a JPEG produced by canvas, replacing any
 * Exif/ICC segments it already has. Segments go after SOI and APP0 (JFIF),
 * which is where readers expect them.
 */
export function injectMetadata(jpeg: Uint8Array, meta: JpegMetadata): Uint8Array {
  const segments = readSegments(jpeg);
  const headerEnd = 2 + segments.reduce((n, s) => n + s.bytes.length, 0);
  const kept = segments.filter((s) => !isExif(s) && !isIcc(s));
  const extra = [meta.exif, ...meta.icc].filter((x): x is Uint8Array => x !== undefined);
  const leadingApp0 = kept[0]?.marker === APP0 ? [kept.shift()!.bytes] : [];
  const parts = [new Uint8Array([0xff, SOI]), ...leadingApp0, ...extra, ...kept.map((s) => s.bytes), jpeg.subarray(headerEnd)];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

/**
 * Remove the thumbnail from an Exif APP1 segment, in place: IFD1 (which
 * describes the thumbnail) is unlinked and its bytes and the thumbnail image
 * are overwritten with zeros. Metadata is carried into a resized or cropped
 * copy, and the thumbnail would still show the original, uncropped photo.
 * Offsets of everything else stay valid because nothing moves.
 */
export function dropExifThumbnail(app1: Uint8Array): Uint8Array {
  const tiff = 10;
  if (app1.length < tiff + 8) return app1;
  const view = new DataView(app1.buffer, app1.byteOffset, app1.byteLength);
  const order = view.getUint16(tiff);
  const little = order === 0x4949;
  if (!little && order !== 0x4d4d) return app1;
  const ifd0 = tiff + view.getUint32(tiff + 4, little);
  if (ifd0 + 2 > app1.length) return app1;
  const nextAt = ifd0 + 2 + view.getUint16(ifd0, little) * 12;
  if (nextAt + 4 > app1.length) return app1;
  const ifd1Offset = view.getUint32(nextAt, little);
  if (ifd1Offset === 0) return app1;
  const ifd1 = tiff + ifd1Offset;
  view.setUint32(nextAt, 0, little);
  if (ifd1 + 2 > app1.length) return app1;
  const count = view.getUint16(ifd1, little);
  const ifdEnd = Math.min(app1.length, ifd1 + 2 + count * 12 + 4);
  // A JPEG thumbnail (offset + length), or an uncompressed one in strips (TIFF style, e.g. Kodak).
  const single = new Map<number, number>();
  const strips: Record<number, number[]> = {};
  for (let i = 0; i < count; i++) {
    const entry = ifd1 + 2 + i * 12;
    if (entry + 12 > app1.length) break;
    const tag = view.getUint16(entry, little);
    const type = view.getUint16(entry + 2, little);
    const n = view.getUint32(entry + 4, little);
    if (tag === 0x0201 || tag === 0x0202) single.set(tag, type === 3 ? view.getUint16(entry + 8, little) : view.getUint32(entry + 8, little));
    if (tag === 0x0111 || tag === 0x0117) {
      // Values that don't fit in the entry are stored elsewhere.
      const size = type === 3 ? 2 : 4;
      const at = n * size <= 4 ? entry + 8 : tiff + view.getUint32(entry + 8, little);
      strips[tag] = Array.from({ length: n }, (_, k) => (at + (k + 1) * size <= app1.length ? (size === 2 ? view.getUint16(at + k * 2, little) : view.getUint32(at + k * 4, little)) : 0));
    }
  }
  const zero = (offset: number, length: number) => {
    const from = tiff + offset;
    if (offset > 0 && from < app1.length) app1.fill(0, from, Math.min(app1.length, from + length));
  };
  if (single.has(0x0201) && single.has(0x0202)) zero(single.get(0x0201)!, single.get(0x0202)!);
  (strips[0x0111] ?? []).forEach((offset, k) => zero(offset, strips[0x0117]?.[k] ?? 0));
  app1.fill(0, ifd1, ifdEnd);
  return app1;
}

/** Whether an Exif APP1 segment links a thumbnail (IFD1). */
export function hasExifThumbnail(app1: Uint8Array): boolean {
  const tiff = 10;
  if (app1.length < tiff + 8) return false;
  const view = new DataView(app1.buffer, app1.byteOffset, app1.byteLength);
  const little = view.getUint16(tiff) === 0x4949;
  const ifd0 = tiff + view.getUint32(tiff + 4, little);
  if (ifd0 + 2 > app1.length) return false;
  const nextAt = ifd0 + 2 + view.getUint16(ifd0, little) * 12;
  return nextAt + 4 <= app1.length && view.getUint32(nextAt, little) !== 0;
}

/** Set the Exif Orientation tag (0x0112) in IFD0 to 1 ("upright"), in place. */
export function resetOrientation(app1: Uint8Array): Uint8Array {
  const tiff = 10; // 0xFFE1, length(2), "Exif\0\0"(6)
  if (app1.length < tiff + 8) return app1;
  const view = new DataView(app1.buffer, app1.byteOffset, app1.byteLength);
  const order = view.getUint16(tiff);
  const little = order === 0x4949; // "II"
  if (!little && order !== 0x4d4d) return app1;
  const ifd0 = tiff + view.getUint32(tiff + 4, little);
  if (ifd0 + 2 > app1.length) return app1;
  const count = view.getUint16(ifd0, little);
  for (let i = 0; i < count; i++) {
    const entry = ifd0 + 2 + i * 12;
    if (entry + 12 > app1.length) break;
    if (view.getUint16(entry, little) === 0x0112) {
      view.setUint16(entry + 8, 1, little);
      break;
    }
  }
  return app1;
}

/** Read the Exif orientation (1-8), or undefined. Exposed for tests and inspection. */
export function readOrientation(app1: Uint8Array): number | undefined {
  const tiff = 10;
  if (app1.length < tiff + 8) return undefined;
  const view = new DataView(app1.buffer, app1.byteOffset, app1.byteLength);
  const order = view.getUint16(tiff);
  const little = order === 0x4949;
  if (!little && order !== 0x4d4d) return undefined;
  const ifd0 = tiff + view.getUint32(tiff + 4, little);
  const count = view.getUint16(ifd0, little);
  for (let i = 0; i < count; i++) {
    const entry = ifd0 + 2 + i * 12;
    if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little);
  }
  return undefined;
}

export interface ExifSummary {
  make?: string;
  model?: string;
  software?: string;
  /** DateTimeOriginal when present, else DateTime, as written ("YYYY:MM:DD HH:MM:SS"). */
  taken?: string;
  orientation?: number;
  /** Whether the photo carries GPS location data. */
  hasGps: boolean;
}

/** Read the commonly useful tags from an Exif APP1 segment (IFD0 + Exif sub-IFD). */
export function readExifSummary(app1: Uint8Array): ExifSummary {
  const tiff = 10;
  const summary: ExifSummary = { hasGps: false };
  if (app1.length < tiff + 8) return summary;
  const view = new DataView(app1.buffer, app1.byteOffset, app1.byteLength);
  const order = view.getUint16(tiff);
  const little = order === 0x4949;
  if (!little && order !== 0x4d4d) return summary;

  const readAscii = (entry: number): string | undefined => {
    const count = view.getUint32(entry + 4, little);
    const at = count <= 4 ? entry + 8 : tiff + view.getUint32(entry + 8, little);
    if (at + count > app1.length) return undefined;
    return String.fromCharCode(...app1.subarray(at, at + count)).replace(/\0+$/, '').trim() || undefined;
  };

  const readIfd = (offset: number, visit: (tag: number, entry: number) => void) => {
    const start = tiff + offset;
    if (start + 2 > app1.length) return;
    const count = view.getUint16(start, little);
    for (let i = 0; i < count; i++) {
      const entry = start + 2 + i * 12;
      if (entry + 12 > app1.length) break;
      visit(view.getUint16(entry, little), entry);
    }
  };

  let exifIfd: number | undefined;
  let dateTime: string | undefined;
  readIfd(view.getUint32(tiff + 4, little), (tag, entry) => {
    if (tag === 0x010f) summary.make = readAscii(entry);
    else if (tag === 0x0110) summary.model = readAscii(entry);
    else if (tag === 0x0131) summary.software = readAscii(entry);
    else if (tag === 0x0132) dateTime = readAscii(entry);
    else if (tag === 0x0112) summary.orientation = view.getUint16(entry + 8, little);
    else if (tag === 0x8825) summary.hasGps = true;
    else if (tag === 0x8769) exifIfd = view.getUint32(entry + 8, little);
  });
  if (exifIfd !== undefined) {
    readIfd(exifIfd, (tag, entry) => {
      if (tag === 0x9003) summary.taken = readAscii(entry);
    });
  }
  summary.taken ??= dateTime;
  return summary;
}
