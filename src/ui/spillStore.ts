/**
 * The page's side of spilling results to on-device storage (see core/spill.ts).
 * Workers write the files; this module decides when a run spills, deletes
 * files nothing refers to any more, and clears folders left behind by tabs
 * that have closed.
 *
 * Each tab has its own folder and holds a Web Lock on it for as long as it is
 * open. A folder whose lock nobody holds belongs to a closed tab and is
 * deleted, so files never outlive the tab that made them for long, even if it
 * crashed.
 */
import { pathsToCollect } from '../core/spill';
import { SPILL_DIR, spillLockName } from '../core/spillLayout';
import type { StudioFile } from '../core/types';

const randomId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** This tab's folder name. */
export const spillSession = randomId();

export function spillAvailable(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function' && typeof Worker !== 'undefined';
}

type Dir = FileSystemDirectoryHandle & { entries(): AsyncIterableIterator<[string, FileSystemHandle]> };

async function spillRoot(create: boolean): Promise<Dir | null> {
  try {
    const root = await navigator.storage.getDirectory();
    return (await root.getDirectoryHandle(SPILL_DIR, { create })) as Dir;
  } catch {
    return null;
  }
}

async function names(dir: Dir): Promise<string[]> {
  const out: string[] = [];
  for await (const [name] of dir.entries()) out.push(name);
  return out;
}

let started: Promise<void> | undefined;

/**
 * Take this tab's lock and clear folders of tabs that are gone. Safe to call
 * repeatedly; runs once. Without Web Locks, other tabs' folders are left
 * alone, as there is no way to tell whether they are still in use.
 */
export function startSpillStore(): Promise<void> {
  started ??= (async () => {
    if (!spillAvailable() || !navigator.locks) return;
    await new Promise<void>((held) => {
      // Never resolves: the lock is released when the tab closes.
      void navigator.locks.request(spillLockName(spillSession), () => {
        held();
        return new Promise(() => undefined);
      });
    });
    const root = await spillRoot(false);
    if (!root) return;
    for (const session of await names(root)) {
      if (session === spillSession) continue;
      await navigator.locks.request(spillLockName(session), { ifAvailable: true }, async (lock) => {
        if (lock) await root.removeEntry(session, { recursive: true }).catch(() => undefined);
      });
    }
  })().catch(() => undefined);
  return started;
}

async function sessionDir(): Promise<Dir | null> {
  const root = await spillRoot(false);
  if (!root) return null;
  try {
    return (await root.getDirectoryHandle(spillSession)) as Dir;
  } catch {
    return null;
  }
}

/** Delete these stored files (paths as in StudioFile.stored). */
export async function releaseStored(paths: string[]): Promise<void> {
  const dir = await sessionDir();
  if (!dir) return;
  for (const path of paths) {
    const [session, name] = path.split('/');
    if (session === spillSession && name) await dir.removeEntry(name).catch(() => undefined);
  }
}

let busy = 0;

/**
 * Run work that writes stored files nothing refers to yet (a run, a ZIP being
 * built). Clean-up waits until it is done, so it can't delete them midway.
 */
export async function holdStored<T>(work: () => Promise<T>): Promise<T> {
  busy++;
  try {
    return await work();
  } finally {
    busy--;
  }
}

/** Delete every stored file of this tab that none of `referenced` uses. */
export async function collectStored(referenced: StudioFile[]): Promise<void> {
  if (busy > 0) return;
  const dir = await sessionDir();
  if (!dir) return;
  const existing = (await names(dir)).map((n) => `${spillSession}/${n}`);
  await releaseStored(pathsToCollect(existing, referenced));
}

/** Names of the files this tab currently keeps on disk (for tests and diagnostics). */
export async function storedFiles(): Promise<string[]> {
  const dir = await sessionDir();
  return dir ? names(dir) : [];
}
