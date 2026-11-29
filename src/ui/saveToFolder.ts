/**
 * Save results straight into a folder the user picks (File System Access API,
 * Chromium-based desktop browsers). Each file is streamed to disk, so large
 * results never have to be zipped in memory. Existing files are never
 * overwritten: a new name like "photo (2).jpg" is chosen instead.
 */

/** The subset of FileSystemDirectoryHandle we use (so tests can pass a fake). */
export interface DirectoryLike {
  name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{ createWritable(): Promise<WritableStream> }>;
}

declare global {
  interface Window {
    showDirectoryPicker?: (options?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: string }) => Promise<DirectoryLike>;
  }
}

export const canSaveToFolder = (): boolean => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';

/** Ask the user for a folder. Resolves null if they cancel. */
export async function pickFolder(): Promise<DirectoryLike | null> {
  try {
    return (await window.showDirectoryPicker!({ id: 'file-studio-output', mode: 'readwrite' })) ?? null;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    throw err;
  }
}

/** Path segments that are safe on every OS: no "..", no characters Windows rejects, no trailing dots. */
export function safeSegments(path: string): string[] {
  return path
    .split(/[\\/]+/)
    .map((s) => s.replace(/[<>:"|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, '').trim())
    .filter((s) => s !== '' && s !== '.' && s !== '..');
}

async function exists(dir: DirectoryLike, name: string): Promise<boolean> {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'NotFoundError' || err.name === 'TypeMismatchError')) return err.name === 'TypeMismatchError';
    throw err;
  }
}

async function freeName(dir: DirectoryLike, name: string, taken: Set<string>): Promise<string> {
  const dot = name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let candidate = name;
  for (let n = 2; taken.has(candidate.toLowerCase()) || (await exists(dir, candidate)); n++) candidate = `${base} (${n})${ext}`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

export interface SaveResult {
  saved: number;
  /** Files written under a new name because one already existed. */
  renamed: number;
}

export async function saveToFolder(
  files: { name: string; blob: Blob }[],
  root: DirectoryLike,
  onProgress?: (saved: number) => void,
): Promise<SaveResult> {
  let renamed = 0;
  const takenByDir = new Map<DirectoryLike, Set<string>>();
  for (const [i, file] of files.entries()) {
    const segments = safeSegments(file.name);
    const leaf = segments.pop() ?? `file-${i + 1}`;
    let dir = root;
    for (const seg of segments) dir = await dir.getDirectoryHandle(seg, { create: true });
    if (!takenByDir.has(dir)) takenByDir.set(dir, new Set());
    const name = await freeName(dir, leaf, takenByDir.get(dir)!);
    if (name !== leaf) renamed++;
    const handle = await dir.getFileHandle(name, { create: true });
    // pipeTo closes the writable stream, which commits the file.
    await file.blob.stream().pipeTo(await handle.createWritable());
    onProgress?.(i + 1);
  }
  return { saved: files.length, renamed };
}
