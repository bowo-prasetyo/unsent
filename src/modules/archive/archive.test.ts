import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createRegistry } from '..';
import { executeInline } from '../../core/executor';
import { defaultParams } from '../../core/params';
import { runRecipe, checkRecipe } from '../../core/pipeline';
import { InlineExecutor } from '../../core/executor';
import type { ParamValues, StudioFile } from '../../core/types';
import { isSystemFile, readZipDirectory, safeEntryPath } from './zipReader';

const registry = createRegistry();
const signal = new AbortController().signal;
const run = (opId: string, inputs: StudioFile[], params: ParamValues = {}) =>
  executeInline(registry, opId, inputs, { ...defaultParams(registry.require(opId).params), ...params }, signal);
const zipFile = (entries: Record<string, Uint8Array | [Uint8Array, object]>, name = 'a.zip'): StudioFile => ({
  name,
  kind: 'zip',
  blob: new Blob([zipSync(entries) as Uint8Array<ArrayBuffer>]),
});
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe('zipReader', () => {
  it('reads names, sizes, dates and methods', () => {
    const mtime = new Date(2024, 4, 6, 7, 8, 10);
    const bytes = zipSync({ 'docs/': [new Uint8Array(), {}], 'docs/a.txt': [strToU8('hello hello hello'), { level: 9, mtime }], 'b.png': [PNG, { level: 0, mtime }] });
    const { entries } = readZipDirectory(bytes);
    expect(entries.map((e) => [e.name, e.isDirectory, e.size, e.method])).toEqual([
      ['docs/', true, 0, 8],
      ['docs/a.txt', false, 17, 8],
      ['b.png', false, 12, 0],
    ]);
    expect(entries[1]!.modified).toBe(mtime.getTime());
    expect(entries[1]!.compressedSize).toBeLessThan(17);
  });

  it('rejects things that are not ZIPs', () => {
    expect(() => readZipDirectory(new Uint8Array(100))).toThrow(/not a valid ZIP/);
  });

  it.each([
    ['a/b.txt', 'a/b.txt'],
    ['../../etc/passwd', 'etc/passwd'],
    ['/abs/path.txt', 'abs/path.txt'],
    ['C:\\Windows\\evil.dll', 'Windows/evil.dll'],
    ['a/./b/../c.txt', 'a/b/c.txt'],
    ['../', null],
  ])('safeEntryPath(%j) = %j', (input, expected) => {
    expect(safeEntryPath(input)).toBe(expected);
  });

  it('recognises system junk', () => {
    expect(['__MACOSX/a/._x.png', 'dir/.DS_Store', 'Thumbs.db', '._file'].every(isSystemFile)).toBe(true);
    expect(isSystemFile('photos/beach.png')).toBe(false);
  });
});

describe('archive operations', () => {
  it('create -> extract round-trips paths, contents, dates and kinds', async () => {
    const t = new Date(2023, 0, 2, 3, 4, 6).getTime();
    const inputs: StudioFile[] = [
      { name: 'notes.txt', kind: 'text', blob: new Blob(['hi']), lastModified: t },
      { name: 'img/pic.png', kind: 'png', blob: new Blob([PNG]), lastModified: t },
      { name: 'notes.txt', kind: 'text', blob: new Blob(['second']) },
    ];
    const zip = (await run('archive.create', inputs, { fileName: 'bundle' })).outputs[0]!;
    expect(zip).toMatchObject({ name: 'bundle.zip', kind: 'zip' });
    const { outputs } = await run('archive.extract', [zip]);
    expect(outputs.map((o) => [o.name, o.kind])).toEqual([
      ['notes.txt', 'text'],
      ['img/pic.png', 'png'],
      ['notes (2).txt', 'text'],
    ]);
    expect(await outputs[2]!.blob.text()).toBe('second');
    expect(outputs[0]!.lastModified).toBe(t);
  });

  it('stores already-compressed files and deflates text in auto mode', async () => {
    const big = 'x'.repeat(10_000);
    const zip = (await run('archive.create', [
      { name: 'a.txt', kind: 'text', blob: new Blob([big]) },
      { name: 'b.png', kind: 'png', blob: new Blob([PNG]) },
    ])).outputs[0]!;
    const { entries } = readZipDirectory(new Uint8Array(await zip.blob.arrayBuffer()));
    expect(entries.map((e) => e.method)).toEqual([8, 0]);
  });

  it('flattens folders and skips system files', async () => {
    const zip = zipFile({ 'a/x.txt': strToU8('1'), 'b/x.txt': strToU8('2'), '__MACOSX/a/._x.txt': strToU8('junk'), 'a/.DS_Store': strToU8('junk') });
    const { outputs } = await run('archive.extract', [zip], { folders: 'flatten' });
    expect(outputs.map((o) => o.name)).toEqual(['x.txt', 'x (2).txt']);
    const all = await run('archive.extract', [zip], { skipSystem: false });
    expect(all.outputs).toHaveLength(4);
  });

  it('neutralises path traversal ("zip slip") and warns', async () => {
    const { outputs, warnings } = await run('archive.extract', [zipFile({ '../../evil.sh': strToU8('rm -rf') })]);
    expect(outputs.map((o) => o.name)).toEqual(['evil.sh']);
    expect(warnings[0]).toMatch(/made safe/);
  });

  it('refuses a zip bomb', async () => {
    const bomb = zipFile({ 'zeros.bin': [new Uint8Array(60 * 1024 * 1024), { level: 9 }] });
    await expect(run('archive.extract', [bomb])).rejects.toThrow(/zip bomb/);
  });

  it('refuses password-protected entries with a clear message', async () => {
    const bytes = zipSync({ 'secret.txt': strToU8('x') });
    // Set the "encrypted" flag in the central directory record.
    const cd = bytes.length - 22 - 46 - 'secret.txt'.length;
    bytes[cd + 8]! |= 1;
    await expect(run('archive.extract', [{ name: 'locked.zip', kind: 'zip', blob: new Blob([bytes]) }])).rejects.toThrow(/"locked.zip" contains password-protected files/);
  });

  it('reports a damaged archive by name', async () => {
    await expect(run('archive.extract', [{ name: 'broken.zip', kind: 'zip', blob: new Blob([new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3])]) }])).rejects.toThrow(/"broken.zip": .*not a valid ZIP/);
  });

  it('lists contents as a CSV report', async () => {
    const zip = zipFile({ 'dir/a.txt': [strToU8('hello'), { mtime: new Date(2020, 0, 1) }] }, 'stuff.zip');
    const { outputs } = await run('archive.inspect', [zip]);
    expect(outputs[0]).toMatchObject({ name: 'stuff-contents.csv', kind: 'csv' });
    const [header, row] = (await outputs[0]!.blob.text()).trim().split('\r\n');
    expect(header).toBe('path,type,size,compressed_size,ratio,method,modified,crc32,encrypted,unsafe_path');
    expect(row).toMatch(/^dir\/a\.txt,file,5,\d+,[\d.]+,(deflate|stored),2020-01-0\dT[\d:.]+Z,3610a686,false,false$/);
  });

  it('only universal operations can follow an extract in a recipe', () => {
    const checks = checkRecipe(registry, [{ opId: 'archive.extract', params: {} }, { opId: 'image.resize', params: {} }], ['zip']);
    expect(checks[1]!.error).toMatch(/only operations that accept any file can follow/);
    const ok = checkRecipe(registry, [{ opId: 'archive.extract', params: {} }, { opId: 'file.rename', params: defaultParams(registry.require('file.rename').params) }, { opId: 'archive.create', params: defaultParams(registry.require('archive.create').params) }], ['zip']);
    expect(ok.map((c) => c.ok)).toEqual([true, true, true]);
  });

  it('runs extract -> rename -> re-zip as a recipe', async () => {
    const zip = zipFile({ 'IMG_1.png': PNG, 'IMG_2.png': PNG });
    const steps = [
      { opId: 'archive.extract', params: defaultParams(registry.require('archive.extract').params) },
      { opId: 'file.rename', params: { ...defaultParams(registry.require('file.rename').params), pattern: 'beach-{n:2}.{ext}' } },
      { opId: 'archive.create', params: { ...defaultParams(registry.require('archive.create').params), fileName: 'renamed' } },
    ];
    const res = await runRecipe(registry, new InlineExecutor(registry), steps, [zip]);
    const { entries } = readZipDirectory(new Uint8Array(await res.outputs[0]!.blob.arrayBuffer()));
    expect(entries.map((e) => e.name)).toEqual(['beach-01.png', 'beach-02.png']);
  });
});
