import { tm } from '../../i18n/messages';
/**
 * Reads a ZIP's central directory: names, sizes, dates, CRCs and flags,
 * without inflating anything. Used to inspect archives and to check them
 * (encryption, zip bombs, unsafe paths) before extracting.
 */

export interface ZipEntry {
  /** Name as stored in the archive (may contain "/", "..", backslashes). */
  name: string;
  isDirectory: boolean;
  method: number;
  encrypted: boolean;
  crc32: number;
  compressedSize: number;
  size: number;
  /** Local time from the DOS timestamp, as ms since epoch. */
  modified: number;
}

export interface ZipDirectory {
  entries: ZipEntry[];
  comment: string;
}

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipError';
  }
}

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;

const latin1 = new TextDecoder('latin1');
const utf8 = new TextDecoder('utf-8');

/** DOS date/time (local time, 2-second resolution) to epoch ms. */
export function dosDateTime(date: number, time: number): number {
  const year = 1980 + (date >> 9);
  const month = ((date >> 5) & 0x0f) - 1;
  const day = date & 0x1f;
  return new Date(year, month, day || 1, time >> 11, (time >> 5) & 0x3f, (time & 0x1f) * 2).getTime();
}

export function readZipDirectory(bytes: Uint8Array): ZipDirectory {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end-of-central-directory record sits within the last 64 KB + 22 bytes (comment length is 16-bit).
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError(tm('tools.code.zip.validZipArchive', 'This is not a valid ZIP archive (no central directory found). It may be truncated.'));
  if (eocd >= 20 && view.getUint32(eocd - 20, true) === ZIP64_LOCATOR_SIG) {
    throw new ZipError(tm('tools.code.zip.zipArchivesOver', 'ZIP64 archives (over 4 GB or 65,535 entries) are not supported yet.'));
  }
  const count = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  const commentLength = view.getUint16(eocd + 20, true);
  const comment = utf8.decode(bytes.subarray(eocd + 22, eocd + 22 + commentLength));

  const entries: ZipEntry[] = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== CEN_SIG) {
      throw new ZipError(tm('tools.code.zip.zipCentralDirectory', 'The ZIP central directory is damaged.'));
    }
    const flags = view.getUint16(p + 8, true);
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const entryCommentLength = view.getUint16(p + 32, true);
    const rawName = bytes.subarray(p + 46, p + 46 + nameLength);
    // Bit 11: name is UTF-8. Otherwise CP437 in theory; latin1 matches how fflate decodes it.
    const name = (flags & 0x800 ? utf8 : latin1).decode(rawName);
    const compressedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    if (compressedSize === 0xffffffff || size === 0xffffffff) {
      throw new ZipError(tm('tools.code.zip.zipArchivesOver', 'ZIP64 archives (over 4 GB or 65,535 entries) are not supported yet.'));
    }
    entries.push({
      name,
      isDirectory: name.endsWith('/'),
      method: view.getUint16(p + 10, true),
      encrypted: (flags & 0x1) !== 0,
      crc32: view.getUint32(p + 16, true),
      compressedSize,
      size,
      modified: dosDateTime(view.getUint16(p + 14, true), view.getUint16(p + 12, true)),
    });
    p += 46 + nameLength + extraLength + entryCommentLength;
  }
  return { entries, comment };
}

export const methodName = (method: number): string =>
  ({ 0: 'stored', 8: 'deflate', 9: 'deflate64', 12: 'bzip2', 14: 'lzma', 93: 'zstd', 99: 'aes' })[method] ?? `method ${method}`;

/**
 * Make an archive path safe to hand back to the user ("zip slip" defence):
 * forward slashes only, no drive letters or leading slashes, no "." or ".."
 * segments. Returns null when nothing usable is left.
 */
export function safeEntryPath(name: string): string | null {
  const parts = name
    .replace(/\\/g, '/')
    .replace(/^[A-Za-z]:/, '')
    .split('/')
    .filter((s) => s !== '' && s !== '.' && s !== '..');
  return parts.length ? parts.join('/') : null;
}

const SYSTEM_FILES = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$|\._[^/]*$)/i;
export const isSystemFile = (path: string): boolean => SYSTEM_FILES.test(path);
