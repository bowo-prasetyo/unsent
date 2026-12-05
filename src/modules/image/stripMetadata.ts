/**
 * Lossless metadata removal for JPEG, PNG and WebP.
 *
 * Works on the container (JPEG segments, PNG chunks, RIFF chunks): the
 * compressed image data is copied byte for byte, so quality and pixels are
 * exactly as before and nothing is re-encoded.
 *
 * Removed: EXIF (GPS, camera, dates, thumbnails), JFIF/JFXX thumbnails, XMP, IPTC/Photoshop data,
 * comments and text chunks, plus unknown ancillary chunks that may carry
 * private data. Kept by default: the colour profile (removing it changes how
 * colours look) and the orientation (removing it turns phone photos
 * sideways), which is rewritten as a minimal EXIF block holding nothing else.
 */
import { tm } from '../../i18n/messages';
import { hasExifThumbnail, isExif, isIcc, readExifSummary, readOrientation, readSegments } from './jpegMetadata';

export interface StripOptions {
  keepColorProfile: boolean;
  keepOrientation: boolean;
}

export interface StripResult {
  bytes: Uint8Array;
  /** Human-readable categories that were removed, e.g. "GPS location". */
  removed: string[];
}

const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));
const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

/** A TIFF structure (as used inside EXIF) holding a single Orientation tag. */
export function minimalExifTiff(orientation: number): Uint8Array {
  // "MM", 42, IFD0 at offset 8; 1 entry: tag 0x0112 SHORT count 1 value; next IFD 0.
  return new Uint8Array([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
}

function describeExif(tiffOrApp1: Uint8Array, isApp1: boolean, removed: Set<string>): number | undefined {
  // readExifSummary/readOrientation expect a JPEG APP1 layout; wrap raw TIFF data to match.
  const app1 = isApp1 ? tiffOrApp1 : concat([new Uint8Array([0xff, 0xe1, 0, 0]), new TextEncoder().encode('Exif\0\0'), tiffOrApp1]);
  try {
    const s = readExifSummary(app1);
    if (s.hasGps) removed.add('GPS location');
    if (s.make || s.model) removed.add('camera details');
    if (s.taken) removed.add('date taken');
    if (hasExifThumbnail(app1)) removed.add('embedded thumbnail');
    removed.add('EXIF data');
    return readOrientation(app1);
  } catch {
    removed.add('EXIF data');
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// JPEG
// ---------------------------------------------------------------------------

const APP0 = 0xe0;
const APP14 = 0xee; // Adobe: describes the colour transform; removing it changes colours.
const COM = 0xfe;

/**
 * APP0 holds JFIF, which some decoders want, but may also carry a thumbnail:
 * inside JFIF itself (rare) or in a "JFXX" extension segment. A thumbnail is
 * a small copy of the photo as first taken, so it can show what an edit
 * removed. Returns the segment to keep (JFIF without thumbnail), or null.
 */
function cleanApp0(seg: { bytes: Uint8Array }, removed: Set<string>): Uint8Array | null {
  const b = seg.bytes;
  const id = ascii(b, 4, 5);
  if (id === 'JFIF\0' && b.length >= 18) {
    if (b[16] === 0 && b[17] === 0) return b;
    // Drop the thumbnail pixels and set its size to 0×0.
    const out = b.slice(0, 18);
    out[2] = 0;
    out[3] = 16;
    out[16] = 0;
    out[17] = 0;
    removed.add('embedded thumbnail');
    return out;
  }
  if (id === 'JFXX\0') {
    removed.add('embedded thumbnail');
    return null;
  }
  return b; // Unknown APP0: keep, as decoders may rely on it.
}

function isXmp(seg: { marker: number; bytes: Uint8Array }) {
  return seg.marker === 0xe1 && ascii(seg.bytes, 4, 28) === 'http://ns.adobe.com/xap/1.0/';
}

export function stripJpeg(jpeg: Uint8Array, opts: StripOptions): StripResult {
  const segments = readSegments(jpeg);
  const headerEnd = 2 + segments.reduce((n, s) => n + s.bytes.length, 0);
  const removed = new Set<string>();
  let orientation: number | undefined;
  const kept: Uint8Array[] = [];
  for (const seg of segments) {
    const m = seg.marker;
    if (isExif(seg)) {
      orientation = describeExif(seg.bytes, true, removed);
    } else if (isXmp(seg)) {
      removed.add('XMP metadata');
    } else if (isIcc(seg)) {
      if (opts.keepColorProfile) kept.push(seg.bytes);
      else removed.add('colour profile');
    } else if (m === 0xed) {
      removed.add('IPTC/Photoshop data');
    } else if (m === COM) {
      removed.add('comments');
    } else if (m === APP0) {
      const keep = cleanApp0(seg, removed);
      if (keep) kept.push(keep);
    } else if (m >= 0xe1 && m <= 0xef && m !== APP14) {
      removed.add('other application data');
    } else {
      // APP0 (JFIF), APP14 (Adobe), DQT, SOF, DHT, DRI…: needed to decode the image.
      kept.push(seg.bytes);
    }
  }
  if (removed.size === 0) return { bytes: jpeg, removed: [] };

  if (opts.keepOrientation && orientation !== undefined && orientation !== 1) {
    const payload = concat([new TextEncoder().encode('Exif\0\0'), minimalExifTiff(orientation)]);
    const app1 = concat([new Uint8Array([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]), payload]);
    // EXIF belongs right after SOI, or after APP0 (JFIF) when present.
    const at = kept[0]?.[1] === APP0 ? 1 : 0;
    kept.splice(at, 0, app1);
  }
  return { bytes: concat([jpeg.subarray(0, 2), ...kept, jpeg.subarray(headerEnd)]), removed: [...removed] };
}

// ---------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Chunks needed to display the image as intended (incl. APNG animation). */
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'bKGD', 'pHYs', 'hIST', 'sPLT', 'acTL', 'fcTL', 'fdAT', 'cICP', 'mDCv', 'cLLi']);

let crcTable: Uint32Array | undefined;
function crc32(data: Uint8Array): number {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let crc = 0xffffffff;
  for (const b of data) crc = crcTable[(crc ^ b) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function stripPng(png: Uint8Array, opts: StripOptions): StripResult {
  if (!PNG_SIGNATURE.every((b, i) => png[i] === b)) throw new Error(tm('tools.code.stripMetadata.pngFile', 'Not a PNG file'));
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const removed = new Set<string>();
  const kept: Uint8Array[] = [png.subarray(0, 8)];
  let orientation: number | undefined;
  let exifAt = -1;
  for (let o = 8; o + 12 <= png.length; ) {
    const length = v.getUint32(o);
    const type = ascii(png, o + 4, 4);
    const chunk = png.subarray(o, o + 12 + length);
    if (PNG_KEEP.has(type)) kept.push(chunk);
    else if (type === 'iCCP') {
      if (opts.keepColorProfile) kept.push(chunk);
      else removed.add('colour profile');
    } else if (type === 'eXIf') {
      orientation = describeExif(png.subarray(o + 8, o + 8 + length), false, removed);
      exifAt = kept.length;
    } else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      removed.add(ascii(png, o + 8, 17) === 'XML:com.adobe.xmp' ? 'XMP metadata' : 'text comments');
    } else if (type === 'tIME') removed.add('modification time');
    else removed.add('other metadata chunks');
    if (type === 'IEND') break;
    o += 12 + length;
  }
  if (removed.size === 0) return { bytes: png, removed: [] };
  if (opts.keepOrientation && orientation !== undefined && orientation !== 1) {
    kept.splice(exifAt, 0, pngChunk('eXIf', minimalExifTiff(orientation)));
  }
  return { bytes: concat(kept), removed: [...removed] };
}

// ---------------------------------------------------------------------------
// WebP (RIFF)
// ---------------------------------------------------------------------------

const VP8X_ICC = 0x20;
const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;

function riffChunk(fourcc: string, data: Uint8Array): Uint8Array {
  const padded = data.length + (data.length & 1);
  const out = new Uint8Array(8 + padded);
  for (let i = 0; i < 4; i++) out[i] = fourcc.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

export function stripWebp(webp: Uint8Array, opts: StripOptions): StripResult {
  if (ascii(webp, 0, 4) !== 'RIFF' || ascii(webp, 8, 4) !== 'WEBP') throw new Error(tm('tools.code.stripMetadata.webpFile', 'Not a WebP file'));
  const v = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const removed = new Set<string>();
  const chunks: { fourcc: string; bytes: Uint8Array }[] = [];
  let orientation: number | undefined;
  for (let o = 12; o + 8 <= webp.length; ) {
    const fourcc = ascii(webp, o, 4);
    const size = v.getUint32(o + 4, true);
    const total = 8 + size + (size & 1);
    const bytes = webp.subarray(o, Math.min(webp.length, o + total));
    if (fourcc === 'EXIF') {
      let tiff = webp.subarray(o + 8, o + 8 + size);
      if (ascii(tiff, 0, 6) === 'Exif\0\0') tiff = tiff.subarray(6); // some writers include the JPEG prefix
      orientation = describeExif(tiff, false, removed);
    } else if (fourcc === 'XMP ') removed.add('XMP metadata');
    else if (fourcc === 'ICCP' && !opts.keepColorProfile) removed.add('colour profile');
    else chunks.push({ fourcc, bytes });
    o += total;
  }
  if (removed.size === 0) return { bytes: webp, removed: [] };

  const vp8x = chunks.find((c) => c.fourcc === 'VP8X');
  if (opts.keepOrientation && orientation !== undefined && orientation !== 1 && vp8x) {
    chunks.push({ fourcc: 'EXIF', bytes: riffChunk('EXIF', minimalExifTiff(orientation)) });
  }
  if (vp8x) {
    // Keep the feature flags truthful about what is left.
    const copy = vp8x.bytes.slice();
    let flags = copy[8]!;
    if (!chunks.some((c) => c.fourcc === 'ICCP')) flags &= ~VP8X_ICC;
    if (!chunks.some((c) => c.fourcc === 'EXIF')) flags &= ~VP8X_EXIF;
    flags &= ~VP8X_XMP;
    copy[8] = flags;
    vp8x.bytes = copy;
  }
  const body = concat(chunks.map((c) => c.bytes));
  const header = new Uint8Array(12);
  header.set(webp.subarray(0, 12));
  new DataView(header.buffer).setUint32(4, 4 + body.length, true);
  return { bytes: concat([header, body]), removed: [...removed] };
}

export function stripMetadata(kind: 'jpeg' | 'png' | 'webp', bytes: Uint8Array, opts: StripOptions): StripResult {
  if (kind === 'jpeg') return stripJpeg(bytes, opts);
  if (kind === 'png') return stripPng(bytes, opts);
  return stripWebp(bytes, opts);
}

/** A category in `removed` ("GPS location"), in the reader's language. */
export function removedName(category: string): string {
  switch (category) {
    case 'GPS location':
      return tm('tools.code.stripMetadata.gps', 'GPS location');
    case 'camera details':
      return tm('tools.code.stripMetadata.camera', 'camera details');
    case 'date taken':
      return tm('tools.code.stripMetadata.dateTaken', 'date taken');
    case 'embedded thumbnail':
      return tm('tools.code.stripMetadata.thumbnail', 'embedded thumbnail');
    case 'EXIF data':
      return tm('tools.code.stripMetadata.exif', 'EXIF data');
    case 'XMP metadata':
      return tm('tools.code.stripMetadata.xmp', 'XMP metadata');
    case 'colour profile':
      return tm('tools.code.stripMetadata.colourProfile', 'colour profile');
    case 'IPTC/Photoshop data':
      return tm('tools.code.stripMetadata.iptc', 'IPTC/Photoshop data');
    case 'comments':
      return tm('tools.code.stripMetadata.comments', 'comments');
    case 'other application data':
      return tm('tools.code.stripMetadata.otherApp', 'other application data');
    case 'text comments':
      return tm('tools.code.stripMetadata.textComments', 'text comments');
    case 'modification time':
      return tm('tools.code.stripMetadata.modified', 'modification time');
    case 'other metadata chunks':
      return tm('tools.code.stripMetadata.otherChunks', 'other metadata chunks');
    default:
      return category;
  }
}
