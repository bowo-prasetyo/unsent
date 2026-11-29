import { zipSync, type Zippable } from 'fflate';
import type { FileKind, StudioFile } from './types';

/** Make names unique for an archive: a.png, a (2).png, a (3).png ... (case-insensitive). */
export function dedupeNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  const used = new Set<string>();
  return names.map((name) => {
    if (!used.has(name.toLowerCase())) {
      used.add(name.toLowerCase());
      seen.set(name.toLowerCase(), 1);
      return name;
    }
    const slash = name.lastIndexOf('/');
    const dot = name.lastIndexOf('.');
    const hasExt = dot > slash + 1;
    const base = hasExt ? name.slice(0, dot) : name;
    const ext = hasExt ? name.slice(dot) : '';
    let n = seen.get(name.toLowerCase()) ?? 1;
    let candidate: string;
    do {
      n++;
      candidate = `${base} (${n})${ext}`;
    } while (used.has(candidate.toLowerCase()));
    seen.set(name.toLowerCase(), n);
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

/** Already-compressed formats gain nothing from deflate; store them. */
const ALREADY_COMPRESSED = new Set<FileKind>(['png', 'jpeg', 'webp', 'gif', 'avif', 'zip']);

export type ZipLevel = 'auto' | 'store' | 'max';

export interface ZipOptions {
  /** auto: deflate text-like files, store already-compressed ones. */
  level?: ZipLevel;
}

/** ZIP's DOS timestamps cannot represent dates before 1980. */
const MIN_ZIP_TIME = new Date(1980, 0, 1, 0, 0, 2).getTime();

export async function zipFiles(files: StudioFile[], options: ZipOptions = {}): Promise<Blob> {
  const level = options.level ?? 'auto';
  const names = dedupeNames(files.map((f) => f.name));
  const entries: Zippable = {};
  for (const [i, file] of files.entries()) {
    const data = new Uint8Array(await file.blob.arrayBuffer());
    const deflate = level === 'max' ? 9 : level === 'store' || ALREADY_COMPRESSED.has(file.kind) ? 0 : 6;
    entries[names[i]!] = [
      data,
      { level: deflate, mtime: file.lastModified !== undefined ? Math.max(file.lastModified, MIN_ZIP_TIME) : undefined },
    ];
  }
  // Synchronous on purpose: fflate's async mode spawns blob: workers, which
  // our CSP forbids. This runs inside an operation worker for archive.create.
  const bytes = zipSync(entries);
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}
