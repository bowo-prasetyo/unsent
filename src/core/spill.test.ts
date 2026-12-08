import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { zipFiles } from './archive';
import { InlineExecutor } from './executor';
import { runRecipe } from './pipeline';
import { OperationRegistry } from './registry';
import { normaliseStored, pathsToCollect, shouldSpill, spillWarning, spillOutputs, unusedStored, type SpillTarget, type StoredWriter, memoryWriter } from './spill';
import { fakeOp, readText, textFile } from './testing';
import type { StudioFile } from './types';

/** A pretend disk: files are kept in a map, so tests can see what was written and deleted. */
class FakeDisk implements SpillTarget {
  files = new Map<string, Uint8Array>();
  opened = 0;
  constructor(
    private readonly session = 's1',
    /** Fail every open after this many (simulates a full disk). */
    private readonly capacity = Infinity,
  ) {}
  async open(): Promise<StoredWriter> {
    if (this.opened >= this.capacity) throw new Error('QuotaExceededError');
    const path = `${this.session}/${++this.opened}`;
    let bytes = new Uint8Array(0);
    const writeAt = (c: Uint8Array, at: number) => {
      if (at + c.length > bytes.length) {
        const grown = new Uint8Array(at + c.length);
        grown.set(bytes);
        bytes = grown;
      }
      bytes.set(c, at);
    };
    return {
      write: (c) => writeAt(c, bytes.length),
      writeAt,
      close: async (type) => {
        this.files.set(path, bytes);
        return { blob: new Blob([bytes], { type }), path };
      },
      abort: async () => undefined,
    };
  }
  release = async (paths: string[]) => {
    for (const p of paths) this.files.delete(p);
  };
}

const upper = fakeOp({
  id: 'test.upper',
  run: async (inputs) => Promise.all(inputs.map(async (f) => ({ ...f, blob: new Blob([(await f.blob.text()).toUpperCase()]) }))),
});
const exclaim = fakeOp({
  id: 'test.exclaim',
  run: async (inputs) => Promise.all(inputs.map(async (f) => ({ ...f, name: `${f.name}!`, blob: new Blob([`${await f.blob.text()}!`]) }))),
});
const passThrough = fakeOp({ id: 'test.same', run: async (inputs) => inputs });
const zipAll = fakeOp({
  id: 'test.zip',
  cardinality: 'all-to-one',
  run: async (inputs, _p, ctx) => [{ name: 'all.zip', kind: 'unknown', blob: await zipFiles(inputs, {}, ctx.output ? await ctx.output() : undefined) }],
});
const registry = new OperationRegistry().register(upper, exclaim, passThrough, zipAll);
const inputs = (): StudioFile[] => [textFile('a.txt', 'one'), textFile('b.txt', 'two'), textFile('c.txt', 'three')];

describe('spilling a batch to disk', () => {
  it('writes every result to disk and frees intermediate results once used', async () => {
    const disk = new FakeDisk();
    const executor = new InlineExecutor(registry, () => disk);
    const res = await runRecipe(registry, executor, [{ opId: 'test.upper', params: {} }, { opId: 'test.exclaim', params: {} }], inputs(), {
      spill: 's1',
      release: disk.release,
    });
    expect(await Promise.all(res.outputs.map(readText))).toEqual(['ONE!', 'TWO!', 'THREE!']);
    expect(res.outputs.every((f) => f.stored && disk.files.has(f.stored))).toBe(true);
    // Six files were written (three per step); the first step's three are gone again.
    expect(disk.opened).toBe(6);
    expect([...disk.files.keys()].sort()).toEqual(res.outputs.map((f) => f.stored).sort());
    expect(res.warnings).toEqual([]);
  });

  it('never writes or deletes an unchanged file twice', async () => {
    const disk = new FakeDisk();
    const executor = new InlineExecutor(registry, () => disk);
    const res = await runRecipe(registry, executor, [{ opId: 'test.upper', params: {} }, { opId: 'test.same', params: {} }], inputs(), { spill: 's1', release: disk.release });
    expect(disk.opened).toBe(3);
    expect(res.outputs.map((f) => f.stored)).toEqual(['s1/1', 's1/2', 's1/3']);
    expect(disk.files.size).toBe(3);
  });

  it('keeps results in memory, and says so, when the disk is full', async () => {
    const disk = new FakeDisk('s1', 2);
    const executor = new InlineExecutor(registry, () => disk);
    const res = await runRecipe(registry, executor, [{ opId: 'test.upper', params: {} }], inputs(), { spill: 's1', release: disk.release, concurrency: 1 });
    expect(await Promise.all(res.outputs.map(readText))).toEqual(['ONE', 'TWO', 'THREE']);
    expect(res.outputs.map((f) => f.stored)).toEqual(['s1/1', 's1/2', undefined]);
    expect(res.warnings).toEqual([spillWarning()]);
    expect(res.failures).toEqual([]);
  });

  it('streams an operation’s own output (a ZIP) straight to disk', async () => {
    const disk = new FakeDisk();
    const executor = new InlineExecutor(registry, () => disk);
    const res = await runRecipe(registry, executor, [{ opId: 'test.zip', params: {} }], inputs(), { spill: 's1' });
    expect(disk.opened).toBe(1); // written once, while being built; not copied again afterwards
    const entries = unzipSync(new Uint8Array(await res.outputs[0]!.blob.arrayBuffer()));
    expect(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, strFromU8(v)]))).toEqual({ 'a.txt': 'one', 'b.txt': 'two', 'c.txt': 'three' });
    expect(res.outputs[0]!.stored).toBe('s1/1');
  });

  it('does nothing different without a spill session', async () => {
    const disk = new FakeDisk();
    const res = await runRecipe(registry, new InlineExecutor(registry, () => disk), [{ opId: 'test.upper', params: {} }], inputs());
    expect(disk.opened).toBe(0);
    expect(res.outputs.some((f) => f.stored)).toBe(false);
  });
});

describe('spill bookkeeping', () => {
  const stored = (name: string, path?: string): StudioFile => ({ ...textFile(name, name), stored: path });

  it('an in-memory output never claims an input’s storage', async () => {
    const input = stored('a', 's/1');
    const changed = { ...input, blob: new Blob(['new']) };
    expect(normaliseStored([input], [input, changed]).map((f) => f.stored)).toEqual(['s/1', undefined]);
    const disk = new FakeDisk('s', 0);
    const warnings: string[] = [];
    const out = await spillOutputs([input], [changed], disk, (w) => warnings.push(w));
    expect(out[0]!.stored).toBeUndefined();
    expect(warnings).toEqual([spillWarning()]);
  });

  it('finds what can be deleted', () => {
    const a = stored('a', 's/1');
    const b = stored('b', 's/2');
    const mem = stored('c');
    expect(unusedStored([a, b, mem], [b])).toEqual(['s/1']);
    expect(pathsToCollect(['s/1', 's/2', 's/3'], [a, mem])).toEqual(['s/2', 's/3']);
  });

  it.each([
    ['never', true, 10e9, false],
    ['always', true, 1, true],
    ['always', false, 1, false],
    ['auto', true, 400e6, false],
    ['auto', true, 600e6, true],
  ] as const)('%s, available %s, %d bytes expected → spill %s', (setting, available, bytes, expected) => {
    expect(shouldSpill(setting, available, bytes, 2e9)).toBe(expected);
  });
});

describe('memoryWriter, written at positions (as MP4 muxers do)', () => {
  const text = async (w: ReturnType<typeof memoryWriter>) => new TextDecoder().decode(await (await w.close('text/plain')).arrayBuffer());
  const enc = (s: string) => new TextEncoder().encode(s);

  it('appends, overwrites across parts, extends past the end and fills gaps with zeros', async () => {
    const w = memoryWriter();
    w.write(enc('hello '));
    w.write(enc('world'));
    w.writeAt(enc('J'), 0);
    w.writeAt(enc('o W'), 4); // spans both parts
    expect(await text(w)).toBe('Jello World');
    w.writeAt(enc('!!'), 10); // half inside, half past the end
    expect(await text(w)).toBe('Jello Worl!!');
    w.writeAt(enc('x'), 14); // past the end, leaving a gap
    expect([...new Uint8Array(await (await w.close('')).arrayBuffer()).slice(12)]).toEqual([0, 0, 120]);
  });

  it('does not change a caller’s buffer that was written earlier', async () => {
    const mine = enc('abcdef');
    const w = memoryWriter();
    w.write(mine);
    w.writeAt(enc('XY'), 2);
    expect(await text(w)).toBe('abXYef');
    expect(new TextDecoder().decode(mine)).toBe('abcdef');
  });
});

