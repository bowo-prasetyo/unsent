import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { memoryWriter } from './spill';
import type { FileKind, OutputWriter, StudioFile } from './types';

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

/**
 * Build a ZIP, streaming: each file is read in chunks and the archive is
 * written to `writer` as it grows, so neither the inputs nor the archive need
 * to fit in memory at once when the writer goes to disk (core/spill.ts).
 * Synchronous deflate on purpose: fflate's async mode spawns blob: workers,
 * which our CSP forbids.
 */
export async function zipFiles(files: StudioFile[], options: ZipOptions = {}, writer: OutputWriter = memoryWriter()): Promise<Blob> {
  const level = options.level ?? 'auto';
  const names = dedupeNames(files.map((f) => f.name));
  let failure: unknown;
  const zip = new Zip((err, chunk) => {
    if (err) failure ??= err;
    else if (failure === undefined) {
      try {
        writer.write(chunk);
      } catch (e) {
        failure = e;
      }
    }
  });
  try {
    for (const [i, file] of files.entries()) {
      const deflate = level === 'max' ? 9 : level === 'store' || ALREADY_COMPRESSED.has(file.kind) ? 0 : 6;
      const entry = deflate === 0 ? new ZipPassThrough(names[i]!) : new ZipDeflate(names[i]!, { level: deflate });
      if (file.lastModified !== undefined) entry.mtime = Math.max(file.lastModified, MIN_ZIP_TIME);
      zip.add(entry);
      const reader = file.blob.stream().getReader();
      let pending: Uint8Array | undefined;
      for (;;) {
        const { done, value } = await reader.read();
        if (failure !== undefined) throw failure;
        // Hold one chunk back so the last one can be pushed with final = true.
        if (done) break;
        if (pending) entry.push(pending);
        pending = value;
      }
      entry.push(pending ?? new Uint8Array(0), true);
    }
    zip.end();
    if (failure !== undefined) throw failure;
    return await writer.close('application/zip');
  } catch (err) {
    zip.terminate();
    await writer.abort().catch(() => undefined);
    throw err;
  }
}
