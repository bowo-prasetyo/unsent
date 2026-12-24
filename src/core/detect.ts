import { looksLikeSvg } from './svgRoot';
import type { FileKind } from './types';

const MIME: Record<FileKind, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  heic: 'image/heic',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  svg: 'image/svg+xml',
  zip: 'application/zip',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  json: 'application/json',
  xml: 'application/xml',
  yaml: 'application/yaml',
  markdown: 'text/markdown',
  text: 'text/plain',
  unknown: 'application/octet-stream',
};

const EXTENSION: Record<FileKind, string> = {
  pdf: 'pdf',
  png: 'png',
  jpeg: 'jpg',
  webp: 'webp',
  gif: 'gif',
  bmp: 'bmp',
  avif: 'avif',
  heic: 'heic',
  mp4: 'mp4',
  mov: 'mov',
  m4a: 'm4a',
  mp3: 'mp3',
  wav: 'wav',
  svg: 'svg',
  zip: 'zip',
  xlsx: 'xlsx',
  csv: 'csv',
  json: 'json',
  xml: 'xml',
  yaml: 'yaml',
  markdown: 'md',
  text: 'txt',
  unknown: 'bin',
};

export const mimeFor = (kind: FileKind): string => MIME[kind];
export const extensionFor = (kind: FileKind): string => EXTENSION[kind];

const ascii = (bytes: Uint8Array, offset: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(offset, offset + length));

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  signature.every((b, i) => bytes[offset + i] === b);

/**
 * Identify a file from its first bytes. Extensions lie (a ".jpg" that is a
 * PNG is common), so operations are offered based on content only.
 */
export function detectKindFromBytes(bytes: Uint8Array): FileKind {
  if (bytes.length < 4) return 'unknown';
  const zip = startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06]);
  if (zip) return 'zip';
  // PDF: "%PDF-x.y" may be preceded by binary junk within the first 1024 bytes
  // (readers allow it), but a text file that merely mentions "%PDF-" is not a PDF.
  const head = ascii(bytes, 0, Math.min(bytes.length, 1024));
  const pdfAt = head.search(/%PDF-\d\.\d/);
  if (pdfAt === 0 || (pdfAt > 0 && !looksLikeText(bytes.subarray(0, pdfAt)))) return 'pdf';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp';
  if ((ascii(bytes, 0, 4) === 'RIFF' || ascii(bytes, 0, 4) === 'RF64') && ascii(bytes, 8, 4) === 'WAVE') return 'wav';
  if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') return 'gif';
  if (ascii(bytes, 0, 2) === 'BM' && bytes.length >= 26) return 'bmp';
  if (ascii(bytes, 4, 4) === 'ftyp') return isoKind(bytes);
  // QuickTime files from before 'ftyp' existed start straight with their movie, data or padding box.
  if (bytes.length >= 8 && QUICKTIME_FIRST_BOXES.has(ascii(bytes, 4, 4)) && new DataView(bytes.buffer, bytes.byteOffset).getUint32(0) >= 8) return 'mov';
  if (isMp3(bytes)) return 'mp3';
  return 'unknown';
}

/**
 * MP3: an ID3v2 tag, then MPEG audio frames; or frames straight away. A frame
 * header is checked in full (sync, layer III, valid bitrate and sample rate),
 * and the next frame must follow where this one ends, when it is in view:
 * two bytes of 0xFF 0xE? alone turn up in many binary files.
 */
function isMp3(bytes: Uint8Array): boolean {
  let at = 0;
  if (ascii(bytes, 0, 3) === 'ID3' && bytes.length >= 10) {
    const size = ((bytes[6]! & 0x7f) << 21) | ((bytes[7]! & 0x7f) << 14) | ((bytes[8]! & 0x7f) << 7) | (bytes[9]! & 0x7f);
    at = 10 + size + (bytes[5]! & 0x10 ? 10 : 0);
    // A large tag (cover art) hides the first frame from view; the tag says enough.
    if (at + 4 > bytes.length) return true;
  }
  const first = mp3FrameLength(bytes, at);
  if (!first) return false;
  const next = at + first;
  return next + 4 > bytes.length ? at > 0 : mp3FrameLength(bytes, next) > 0;
}

const MP3_BITRATES = [
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], // MPEG-1 layer III
  [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], // MPEG-2 and 2.5 layer III
];
const MP3_RATES = [
  [11025, 12000, 8000], // MPEG-2.5
  [],
  [22050, 24000, 16000], // MPEG-2
  [44100, 48000, 32000], // MPEG-1
];

/** The length in bytes of the layer III frame whose header is at `at`, or 0 if there is none. */
function mp3FrameLength(bytes: Uint8Array, at: number): number {
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1]! & 0xe0) !== 0xe0) return 0;
  const version = (bytes[at + 1]! >> 3) & 3;
  const layer = (bytes[at + 1]! >> 1) & 3;
  const bitrateIndex = bytes[at + 2]! >> 4;
  const rateIndex = (bytes[at + 2]! >> 2) & 3;
  if (version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return 0;
  const bitrate = MP3_BITRATES[version === 3 ? 0 : 1]![bitrateIndex]! * 1000;
  const rate = MP3_RATES[version]![rateIndex]!;
  const padding = (bytes[at + 2]! >> 1) & 1;
  return Math.floor(((version === 3 ? 144 : 72) * bitrate) / rate) + padding;
}

/** HEVC-coded HEIF brands: iPhone photos ("heic"), bursts and sequences. */
const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs']);
const AVIF_BRANDS = new Set(['avif', 'avis']);

/**
 * AVIF and HEIC share the HEIF container ("ftyp" box). The major brand
 * usually says which; files with a generic major brand ("mif1", "msf1")
 * say it among their compatible brands.
 */
function heifKind(bytes: Uint8Array): FileKind {
  const size = Math.min(bytes.length, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0));
  const major = ascii(bytes, 8, 4);
  const compatible: string[] = [];
  for (let o = 16; o + 4 <= size; o += 4) compatible.push(ascii(bytes, o, 4));
  if (AVIF_BRANDS.has(major)) return 'avif';
  if (HEIC_BRANDS.has(major)) return 'heic';
  if (compatible.some((b) => AVIF_BRANDS.has(b))) return 'avif';
  if (compatible.some((b) => HEIC_BRANDS.has(b))) return 'heic';
  return 'unknown';
}

/** Brands of MP4 files with video. Sound-only ones are M4A ('M4A ', 'M4B '); 'M4P ' (protected iTunes purchases) can't be read. */
const MP4_BRANDS = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'mp71', 'avc1', 'M4V ', 'M4VH', 'M4VP', 'dash', 'mmp4', 'MSNV', 'NDAS', 'XAVC', 'f4v ']);
const MOV_BRAND = 'qt  ';
const QUICKTIME_FIRST_BOXES = new Set(['moov', 'mdat', 'wide']);

/**
 * Files with an 'ftyp' box: HEIF images first (AVIF, HEIC), then MP4 and
 * QuickTime video, by major brand, else by compatible brands.
 */
function isoKind(bytes: Uint8Array): FileKind {
  const heif = heifKind(bytes);
  if (heif !== 'unknown') return heif;
  const size = Math.min(bytes.length, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0));
  const major = ascii(bytes, 8, 4);
  if (major === MOV_BRAND) return 'mov';
  if (MP4_BRANDS.has(major)) return 'mp4';
  if (major === 'M4A ' || major === 'M4B ') return 'm4a';
  if (major === 'M4P ') return 'unknown';
  const compatible: string[] = [];
  for (let o = 16; o + 4 <= size; o += 4) compatible.push(ascii(bytes, o, 4));
  if (compatible.includes(MOV_BRAND)) return 'mov';
  if (compatible.some((b) => MP4_BRANDS.has(b))) return 'mp4';
  return 'unknown';
}

/**
 * Heuristic: is this the start of a text file? UTF-8 (with or without BOM)
 * or UTF-16 with a BOM, and no NUL bytes or other control characters.
 */
export function looksLikeText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return true;
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return true;
  // The sample may end mid-character; only the last 3 bytes are allowed to be cut off.
  const sample = bytes.subarray(0, Math.max(0, bytes.length - 3));
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample);
  } catch {
    return false;
  }
  let control = 0;
  for (const b of bytes) {
    if (b === 0) return false;
    if (b < 0x09 || (b > 0x0d && b < 0x20)) control++;
  }
  return control / bytes.length < 0.01;
}

/** Decode text with BOM handling (UTF-8 by default, UTF-16 when a BOM says so). */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  return new TextDecoder('utf-8').decode(bytes); // strips a UTF-8 BOM
}

export const MARKDOWN_EXTENSIONS = ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdwn'];

const extOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

/** Does the head of a text file look like delimited rows (CSV/TSV/semicolon)? */
function looksDelimited(text: string): boolean {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '').slice(0, 6);
  if (lines.length < 2) return false;
  // The last line of a sample may be cut off; ignore it when we have enough.
  const complete = lines.length > 2 ? lines.slice(0, -1) : lines;
  return [',', '\t', ';', '|'].some((d) => {
    const counts = complete.map((l) => l.split(d).length - 1);
    return counts[0]! > 0 && counts.every((c) => c === counts[0]);
  });
}

/**
 * Classify a text file. Text formats have no magic bytes, so the extension
 * is a hint that must agree with the content; content alone decides when
 * there is no usable extension.
 */
export function detectTextKind(text: string, name = ''): FileKind {
  const t = text.replace(/^\uFEFF/, '').trimStart();
  const ext = extOf(name);
  const jsonLike = t.startsWith('{') || t.startsWith('[');
  const xmlLike = t.startsWith('<?xml') || /^<[A-Za-z_!]/.test(t);
  if (ext === 'json' || ext === 'geojson') return jsonLike ? 'json' : 'text';
  if (['xml', 'svg', 'xhtml', 'rss', 'atom', 'gpx', 'kml', 'xsd', 'xsl', 'plist'].includes(ext)) return xmlLike ? 'xml' : 'text';
  if (ext === 'yaml' || ext === 'yml') return 'yaml';
  // Before the content checks: Markdown may start with YAML front matter ("---") or hold a table that looks like delimited rows.
  if (MARKDOWN_EXTENSIONS.includes(ext)) return 'markdown';
  if (['csv', 'tsv', 'tab', 'psv'].includes(ext)) return 'csv';
  if (jsonLike) return 'json';
  if (t.startsWith('<?xml')) return 'xml';
  if (t.startsWith('%YAML') || t.startsWith('---\n') || t.startsWith('---\r\n')) return 'yaml';
  if (looksDelimited(t)) return 'csv';
  return 'text';
}

/**
 * A ZIP's central directory (names and total uncompressed size), read from
 * the end of the file only: the directory is small even when the archive is
 * huge. Returns null when it can't be found (e.g. ZIP64 or damage).
 */
export async function zipDirectory(blob: Blob): Promise<{ names: string[]; uncompressed: number } | null> {
  const tailSize = Math.min(blob.size, 65_557); // max comment (65,535) + EOCD record (22)
  const tail = new Uint8Array(await blob.slice(blob.size - tailSize).arrayBuffer());
  const view = new DataView(tail.buffer);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const size = view.getUint32(eocd + 12, true);
  const offset = view.getUint32(eocd + 16, true);
  if (offset + size > blob.size || size > 16 * 1024 * 1024) return null;
  const cd = new Uint8Array(await blob.slice(offset, offset + size).arrayBuffer());
  const cdView = new DataView(cd.buffer);
  const names: string[] = [];
  let uncompressed = 0;
  const decoder = new TextDecoder();
  for (let p = 0; p + 46 <= cd.length && cdView.getUint32(p, true) === 0x02014b50; ) {
    const nameLength = cdView.getUint16(p + 28, true);
    uncompressed += cdView.getUint32(p + 24, true);
    names.push(decoder.decode(cd.subarray(p + 46, p + 46 + nameLength)));
    p += 46 + nameLength + cdView.getUint16(p + 30, true) + cdView.getUint16(p + 32, true);
  }
  return { names, uncompressed };
}

export async function zipEntryNames(blob: Blob): Promise<string[] | null> {
  return (await zipDirectory(blob))?.names ?? null;
}

/**
 * A PDF may be preceded by text (PDF 2.0 §7.5.2 lets readers ignore up to
 * 1 KB before the header, e.g. print-job comments). Accept that only when
 * the header starts a line; `hasPdfTrailer` then confirms the file really
 * ends like a PDF, so a note that merely mentions "%PDF-1.7" stays text.
 */
function looksLikeTextPrefixedPdf(head: Uint8Array): boolean {
  return /(^|[\r\n])%PDF-\d\.\d/.test(ascii(head, 0, Math.min(head.length, 1024)));
}

async function hasPdfTrailer(blob: Blob): Promise<boolean> {
  const tail = ascii(new Uint8Array(await blob.slice(Math.max(0, blob.size - 1024)).arrayBuffer()), 0, 1024);
  return tail.includes('%%EOF') && tail.includes('startxref');
}

/** Content-first detection. `name` only helps tell text formats apart. */
export async function detectKind(blob: Blob, name = ''): Promise<FileKind> {
  const head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  const binary = detectKindFromBytes(head);
  if (binary === 'zip') {
    // Office files are ZIPs; an Excel workbook has a workbook part.
    const names = await zipEntryNames(blob);
    return names?.includes('xl/workbook.xml') ? 'xlsx' : 'zip';
  }
  if (binary !== 'unknown') return binary;
  if (looksLikeTextPrefixedPdf(head) && (await hasPdfTrailer(blob))) return 'pdf';
  if (!looksLikeText(head)) return 'unknown';
  const text = decodeText(head);
  // An SVG is an image whatever its name. A long comment or DOCTYPE can push the root past the first 4 KB.
  const svg = looksLikeSvg(text) ?? (blob.size > head.length && looksLikeSvg(decodeText(new Uint8Array(await blob.slice(0, 64 * 1024).arrayBuffer()))));
  if (svg) return 'svg';
  return detectTextKind(text, name);
}

/** Replace (or add) the extension of a file name. */
export function replaceExtension(name: string, ext: string): string {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  return `${base}.${ext}`;
}

/** "photo.jpg" + "-small" -> "photo-small.jpg" (optionally changing extension). */
export function withSuffix(name: string, suffix: string, ext?: string): string {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const currentExt = dot > 0 ? name.slice(dot + 1) : '';
  const finalExt = ext ?? currentExt;
  return finalExt ? `${base}${suffix}.${finalExt}` : `${base}${suffix}`;
}
