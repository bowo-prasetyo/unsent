/// <reference lib="webworker" />
/**
 * Writes spilled results to the Origin Private File System, from inside an
 * operation worker. Synchronous access handles are used because they are the
 * one OPFS write API that every current browser offers (Safari since 15.2),
 * and they only exist in workers.
 *
 * Layout: <SPILL_DIR>/<session>/<random id>. The page that owns a session
 * deletes its files when nothing refers to them (ui/spillStore.ts).
 */
import { tm } from '../../i18n/messages';
import type { SpillTarget, StoredWriter } from '../spill';
import { SPILL_DIR } from '../spillLayout';

/** Leave this much free so the browser and other sites keep working. */
const HEADROOM = 64 * 1024 * 1024;

interface SyncHandle {
  write(buffer: BufferSource, options?: { at?: number }): number;
  flush(): void;
  close(): void;
}

async function sessionDir(session: string): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  const base = await root.getDirectoryHandle(SPILL_DIR, { create: true });
  return base.getDirectoryHandle(session, { create: true });
}

async function hasRoom(bytes: number): Promise<boolean> {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    return quota === undefined || usage === undefined || quota - usage > bytes + HEADROOM;
  } catch {
    return true; // Unknown: try, and handle a quota error if it comes.
  }
}

export function opfsSpillTarget(session: string): SpillTarget {
  return {
    async open(sizeHint = 0): Promise<StoredWriter> {
      if (!(await hasRoom(sizeHint))) throw new Error(tm('tools.code.spill.enoughStorageSpace', 'Not enough storage space'));
      const dir = await sessionDir(session);
      const id = crypto.randomUUID();
      const fileHandle = await dir.getFileHandle(id, { create: true });
      const createSync = (fileHandle as FileSystemFileHandle & { createSyncAccessHandle?: () => Promise<SyncHandle> }).createSyncAccessHandle;
      if (!createSync) {
        await dir.removeEntry(id).catch(() => undefined);
        throw new Error(tm('tools.code.spill.browserWriteDevice', 'This browser cannot write to on-device storage'));
      }
      const handle = await createSync.call(fileHandle);
      /** The end of the file, which positional writes can move. */
      let size = 0;
      let open = true;
      const finish = () => {
        if (open) handle.close();
        open = false;
      };
      return {
        write(chunk) {
          const written = handle.write(chunk as Uint8Array<ArrayBuffer>, { at: size });
          if (written !== chunk.byteLength) throw new Error(tm('tools.code.spill.enoughStorageSpace', 'Not enough storage space'));
          size += written;
        },
        writeAt(chunk, position) {
          const written = handle.write(chunk as Uint8Array<ArrayBuffer>, { at: position });
          if (written !== chunk.byteLength) throw new Error(tm('tools.code.spill.enoughStorageSpace', 'Not enough storage space'));
          size = Math.max(size, position + written);
        },
        async close(type) {
          handle.flush();
          finish();
          const file = await fileHandle.getFile();
          // A slice keeps reading from disk, and carries the MIME type the File lacks.
          return { blob: file.slice(0, file.size, type), path: `${session}/${id}` };
        },
        async abort() {
          finish();
          await dir.removeEntry(id).catch(() => undefined);
        },
      };
    },
  };
}
