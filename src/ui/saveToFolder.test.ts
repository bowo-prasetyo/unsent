import { describe, expect, it } from 'vitest';
import { safeSegments, saveToFolder, type DirectoryLike } from './saveToFolder';

/** An in-memory folder implementing the parts of the File System Access API we use. */
class MemoryDir implements DirectoryLike {
  dirs = new Map<string, MemoryDir>();
  files = new Map<string, Uint8Array>();
  constructor(public name: string) {}
  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    if (!this.dirs.has(name)) {
      if (!options?.create) throw new DOMException('missing', 'NotFoundError');
      this.dirs.set(name, new MemoryDir(name));
    }
    return this.dirs.get(name)!;
  }
  async getFileHandle(name: string, options?: { create?: boolean }) {
    if (!this.files.has(name) && !options?.create) throw new DOMException('missing', 'NotFoundError');
    return {
      createWritable: async () => {
        const chunks: Uint8Array[] = [];
        return new WritableStream<Uint8Array>({
          write: (c) => void chunks.push(c),
          close: () => {
            const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
            let o = 0;
            for (const c of chunks) {
              out.set(c, o);
              o += c.length;
            }
            this.files.set(name, out);
          },
        });
      },
    };
  }
}

const text = (s: string) => new Blob([s]);
const read = (d: MemoryDir, name: string) => new TextDecoder().decode(d.files.get(name));

describe('saveToFolder', () => {
  it('writes files, creates subfolders and never overwrites', async () => {
    const root = new MemoryDir('out');
    root.files.set('a.txt', new TextEncoder().encode('existing'));
    const progress: number[] = [];
    const result = await saveToFolder(
      [
        { name: 'a.txt', blob: text('new a') },
        { name: 'docs/b.txt', blob: text('b') },
        { name: 'A.txt', blob: text('second new a') },
      ],
      root,
      (n) => progress.push(n),
    );
    expect(result).toEqual({ saved: 3, renamed: 1 });
    expect(read(root, 'a.txt')).toBe('existing');
    expect(read(root, 'a (2).txt')).toBe('new a');
    // This fake folder is case-sensitive (like Linux), so "A.txt" is a different file. On
    // case-insensitive systems the existence check finds "a.txt" and picks another name.
    expect(read(root, 'A.txt')).toBe('second new a');
    expect(read(root.dirs.get('docs')!, 'b.txt')).toBe('b');
    expect(progress).toEqual([1, 2, 3]);
  });

  it.each([
    ['../../etc/passwd', ['etc', 'passwd']],
    ['C:\\Users\\x.txt', ['C-', 'Users', 'x.txt']],
    ['what?.txt', ['what-.txt']],
    ['trailing. ', ['trailing']],
    ['a/./b', ['a', 'b']],
  ])('safeSegments(%j)', (input, expected) => {
    expect(safeSegments(input)).toEqual(expected);
  });
});
