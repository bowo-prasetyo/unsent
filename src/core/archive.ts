import { zipSync, type Zippable } from 'fflate';
import type { StudioFile } from './types';

/** Make names unique for an archive: a.png, a (2).png, a (3).png ... */
export function dedupeNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  const used = new Set<string>();
  return names.map((name) => {
    if (!used.has(name.toLowerCase())) {
      used.add(name.toLowerCase());
      seen.set(name.toLowerCase(), 1);
      return name;
    }
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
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
const STORE = new Set(['png', 'jpeg', 'webp', 'gif', 'avif', 'zip']);

export async function zipFiles(files: StudioFile[]): Promise<Blob> {
  const names = dedupeNames(files.map((f) => f.name));
  const entries: Zippable = {};
  for (const [i, file] of files.entries()) {
    const data = new Uint8Array(await file.blob.arrayBuffer());
    entries[names[i]!] = [data, { level: STORE.has(file.kind) ? 0 : 6 }];
  }
  // Synchronous on purpose: fflate's async mode spawns blob: workers, which
  // our CSP forbids. Moving archiving into the worker pool is tracked in the spec.
  const bytes = zipSync(entries);
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}
