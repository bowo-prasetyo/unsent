import type { FileKind } from './types';

const MIME: Record<FileKind, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  zip: 'application/zip',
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
  zip: 'zip',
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
  // PDF: "%PDF-" may be preceded by junk within the first 1024 bytes (spec allows it).
  const head = ascii(bytes, 0, Math.min(bytes.length, 1024));
  if (head.includes('%PDF-')) return 'pdf';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp';
  if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') return 'gif';
  if (ascii(bytes, 0, 2) === 'BM' && bytes.length >= 26) return 'bmp';
  if (ascii(bytes, 4, 4) === 'ftyp') {
    const brand = ascii(bytes, 8, 4);
    if (brand === 'avif' || brand === 'avis') return 'avif';
  }
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) return 'zip';
  return 'unknown';
}

export async function detectKind(blob: Blob): Promise<FileKind> {
  const head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer());
  return detectKindFromBytes(head);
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
