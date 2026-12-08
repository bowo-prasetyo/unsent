/**
 * Spilling results to on-device storage.
 *
 * A long batch (500 photos, a 3 GB archive) produces results faster than the
 * user downloads them. Held as in-memory Blobs they add up until the tab is
 * killed, which happens soonest on iPhones and iPads. When a run spills, each
 * output is written to the Origin Private File System as soon as it is made,
 * and the app keeps only a disk-backed File that reads from there.
 *
 * This module holds the storage-independent rules, so they can be tested
 * without a browser: what to write, what to keep, what to delete. The OPFS
 * implementation lives in `worker/opfsSpill.ts` (writing, inside workers) and
 * `ui/spillStore.ts` (listing and cleaning up, on the page).
 */
import { tm } from '../i18n/messages';
import type { OutputWriter, StudioFile } from './types';

/** A writer whose result is stored on disk under `path`. */
export interface StoredWriter {
  write(chunk: Uint8Array): void;
  writeAt(chunk: Uint8Array, position: number): void;
  close(type: string): Promise<{ blob: Blob; path: string }>;
  abort(): Promise<void>;
}

/** Where spilled outputs are written. */
export interface SpillTarget {
  /** Open a new file. Rejects when storage is unavailable or full. */
  open(sizeHint?: number): Promise<StoredWriter>;
}

export const spillWarning = () => tm('tools.code.spill.full', 'This device’s storage is full or unavailable, so some results were kept in memory instead.');

/** Collects chunks in memory: the default when nothing spills. */
export function memoryWriter(): OutputWriter {
  let parts: Uint8Array[] = [];
  /** Where each part starts, and the end of the output. */
  let starts: number[] = [];
  let end = 0;
  const append = (chunk: Uint8Array) => {
    parts.push(chunk);
    starts.push(end);
    end += chunk.byteLength;
  };
  return {
    write: append,
    writeAt(chunk, position) {
      if (position >= end) {
        if (position > end) append(new Uint8Array(position - end)); // A gap reads as zeros.
        append(chunk.slice());
        return;
      }
      // Overwrite the parts it covers; anything past the end is appended.
      const inside = Math.min(chunk.byteLength, end - position);
      let i = starts.findLastIndex((s) => s <= position);
      let done = 0;
      while (done < inside) {
        const part = parts[i]!;
        const offset = position + done - starts[i]!;
        const n = Math.min(part.byteLength - offset, inside - done);
        // Parts may be views of a caller's buffer: copy before changing one.
        if (offset === 0 && n === part.byteLength) parts[i] = chunk.slice(done, done + n);
        else {
          const copy = part.slice();
          copy.set(chunk.subarray(done, done + n), offset);
          parts[i] = copy;
        }
        done += n;
        i++;
      }
      if (inside < chunk.byteLength) append(chunk.slice(inside));
    },
    close: async (type) => new Blob(parts as Uint8Array<ArrayBuffer>[], { type }),
    abort: async () => {
      parts = [];
      starts = [];
      end = 0;
    },
  };
}

/** Blobs that are already on disk, remembered so they aren't written twice. */
const storedBlobs = new WeakMap<Blob, string>();

/** An OutputWriter for operations that writes to the spill target, falling back to memory. */
export function spillingOutputFactory(target: SpillTarget, warn: (m: string) => void): () => Promise<OutputWriter> {
  return async () => {
    let inner: StoredWriter;
    try {
      inner = await target.open();
    } catch {
      warn(spillWarning());
      return memoryWriter();
    }
    return {
      write: (chunk) => inner.write(chunk),
      writeAt: (chunk, position) => inner.writeAt(chunk, position),
      async close(type) {
        const { blob, path } = await inner.close(type);
        storedBlobs.set(blob, path);
        return blob;
      },
      abort: () => inner.abort(),
    };
  };
}

async function copyToTarget(blob: Blob, target: SpillTarget): Promise<{ blob: Blob; path: string }> {
  const writer = await target.open(blob.size);
  try {
    const reader = blob.stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      writer.write(value);
    }
    return await writer.close(blob.type);
  } catch (err) {
    await writer.abort().catch(() => undefined);
    throw err;
  }
}

/**
 * Write an invocation's outputs to disk. Outputs that are one of the inputs,
 * unchanged (e.g. "no metadata to remove"), keep the input's storage. When
 * storage fails, the output stays in memory and the user is told once.
 */
export async function spillOutputs(inputs: StudioFile[], outputs: StudioFile[], target: SpillTarget, warn: (m: string) => void): Promise<StudioFile[]> {
  let failed = false;
  const result: StudioFile[] = [];
  for (const out of outputs) {
    const same = inputs.find((i) => i.blob === out.blob);
    if (same) {
      result.push({ ...out, stored: same.stored });
      continue;
    }
    const known = storedBlobs.get(out.blob);
    if (known) {
      result.push({ ...out, stored: known });
      continue;
    }
    if (!failed) {
      try {
        const { blob, path } = await copyToTarget(out.blob, target);
        storedBlobs.set(blob, path);
        result.push({ ...out, blob, stored: path });
        continue;
      } catch {
        failed = true;
        warn(spillWarning());
      }
    }
    // Spread copies an input's `stored`; an in-memory output must not claim it.
    const { stored: _drop, ...inMemory } = out;
    result.push(inMemory);
  }
  return result;
}

/**
 * Without spilling, an output must only claim an input's storage when it is
 * that very input; `{ ...input, blob }` would otherwise copy the path along.
 */
export function normaliseStored(inputs: StudioFile[], outputs: StudioFile[]): StudioFile[] {
  return outputs.map((out) => {
    if (out.stored === undefined || inputs.some((i) => i.blob === out.blob && i.stored === out.stored)) return out;
    const { stored: _drop, ...rest } = out;
    return rest;
  });
}

const storedPaths = (files: StudioFile[]) => new Set(files.flatMap((f) => (f.stored ? [f.stored] : [])));

/** Stored files of `previous` that none of `keep` uses any more: intermediate results a later step has consumed. */
export function unusedStored(previous: StudioFile[], ...keep: StudioFile[][]): string[] {
  const kept = storedPaths(keep.flat());
  return [...storedPaths(previous)].filter((p) => !kept.has(p));
}

/** Stored paths that nothing on the page refers to any more. */
export function pathsToCollect(existing: string[], referenced: StudioFile[]): string[] {
  const kept = storedPaths(referenced);
  return existing.filter((p) => !kept.has(p));
}

export type DiskSetting = 'auto' | 'always' | 'never';

/**
 * Should this run spill? "auto" spills once the results would take a
 * quarter of what this tab can probably use: by then holding them in memory
 * starts to compete with the processing itself.
 */
export function shouldSpill(setting: DiskSetting, available: boolean, expectedBytes: number, budgetBytes: number): boolean {
  if (!available || setting === 'never') return false;
  return setting === 'always' || expectedBytes > budgetBytes * 0.25;
}
