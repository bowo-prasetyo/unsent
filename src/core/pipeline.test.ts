import { describe, expect, it } from 'vitest';
import { InlineExecutor } from './executor';
import { checkRecipe, runRecipe, runStep } from './pipeline';
import { OperationRegistry } from './registry';
import { fakeOp, readText, textFile } from './testing';

const registry = new OperationRegistry().register(
  fakeOp({
    id: 't.upper',
    accepts: ['unknown'],
    run: async ([f]) => [{ ...f!, blob: new Blob([(await f!.blob.text()).toUpperCase()]) }],
  }),
  fakeOp({
    id: 't.fail-on-bad',
    run: async ([f]) => {
      if (f!.name.includes('bad')) throw new Error('corrupt');
      return [f!];
    },
  }),
  fakeOp({
    id: 't.join',
    cardinality: 'all-to-one',
    minInputs: 2,
    outputKind: () => 'zip',
    run: async (fs) => [{ name: 'joined', kind: 'zip', blob: new Blob([(await Promise.all(fs.map((f) => f.blob.text()))).join('+')]) }],
  }),
  fakeOp({
    id: 't.split',
    cardinality: 'each-to-many',
    run: async ([f]) => (await f!.blob.text()).split('').map((c, i) => textFile(`${f!.name}-${i}`, c)),
  }),
  fakeOp({ id: 't.zip-only', accepts: ['zip'] }),
  fakeOp({
    id: 't.chunked',
    run: async (inputs, _p, ctx) => {
      for (const f of [0.25, 0.5, 0.75]) ctx.progress(f);
      return inputs;
    },
  }),
  fakeOp({
    id: 't.slow',
    run: async (inputs, _p, ctx) => {
      await new Promise((r) => setTimeout(r, 20));
      if (ctx.signal.aborted) throw new Error('aborted');
      return inputs;
    },
  }),
);
const executor = new InlineExecutor(registry);

describe('checkRecipe', () => {
  it('type-checks each step against the previous output', () => {
    const checks = checkRecipe(registry, [{ opId: 't.join', params: {} }, { opId: 't.zip-only', params: {} }], ['unknown', 'unknown']);
    expect(checks.map((c) => c.ok)).toEqual([true, true]);
    expect(checks[1]!.inputKinds).toEqual(['zip']);
  });

  it('reports the first incompatible step and marks later ones', () => {
    const checks = checkRecipe(
      registry,
      [{ opId: 't.zip-only', params: {} }, { opId: 't.upper', params: {} }],
      ['unknown'],
    );
    expect(checks[0]).toMatchObject({ ok: false, error: 't.zip-only does not accept unknown files' });
    expect(checks[1]).toMatchObject({ ok: false, error: 'A previous step has an error' });
  });

  it('enforces minimum input counts', () => {
    expect(checkRecipe(registry, [{ opId: 't.join', params: {} }], ['unknown'])[0]!.error).toMatch(/at least 2/);
  });
});

describe('running', () => {
  it('runs a multi-step recipe and preserves order', async () => {
    const files = ['ab', 'c', 'de'].map((t, i) => textFile(`f${i}`, t));
    const res = await runRecipe(registry, executor, [{ opId: 't.upper', params: {} }, { opId: 't.join', params: {} }], files);
    expect(res.outputs).toHaveLength(1);
    expect(await readText(res.outputs[0]!)).toBe('AB+C+DE');
  });

  it('fans out with each-to-many', async () => {
    const res = await runStep(registry, executor, { opId: 't.split', params: {} }, [textFile('x', 'abc'), textFile('y', 'de')]);
    expect(res.outputs.map((f) => f.name)).toEqual(['x-0', 'x-1', 'x-2', 'y-0', 'y-1']);
  });

  it('collects per-file failures without failing the batch', async () => {
    const files = [textFile('good1', ''), textFile('bad', ''), textFile('good2', '')];
    const res = await runStep(registry, executor, { opId: 't.fail-on-bad', params: {} }, files);
    expect(res.outputs.map((f) => f.name)).toEqual(['good1', 'good2']);
    expect(res.failures).toEqual([{ step: 0, file: 'bad', error: 'corrupt' }]);
  });

  it('respects the concurrency limit and reports progress', async () => {
    let inFlight = 0;
    let peak = 0;
    const counting = {
      execute: async (...args: Parameters<InlineExecutor['execute']>) => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return executor.execute(...args);
      },
    };
    const progress: number[] = [];
    const files = Array.from({ length: 10 }, (_, i) => textFile(`f${i}`, 'x'));
    await runStep(registry, counting, { opId: 't.upper', params: {} }, files, { concurrency: 3, onProgress: (p) => progress.push(p.done) });
    expect(peak).toBe(3);
    expect(progress).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('stops on abort', async () => {
    const controller = new AbortController();
    const files = Array.from({ length: 20 }, (_, i) => textFile(`f${i}`, 'x'));
    const run = runStep(registry, executor, { opId: 't.slow', params: {} }, files, { signal: controller.signal, concurrency: 2 });
    setTimeout(() => controller.abort(), 5);
    await expect(run).rejects.toThrow('Cancelled');
  });

  it('refuses to run a recipe that does not type-check', async () => {
    await expect(runRecipe(registry, executor, [{ opId: 't.zip-only', params: {} }], [textFile('a', '')])).rejects.toThrow(/does not accept/);
  });

  it('reports progress inside a running invocation', async () => {
    const seen: number[] = [];
    await runStep(registry, executor, { opId: 't.chunked', params: {} }, [textFile('big', 'x')], {
      onProgress: (p) => seen.push(p.done + (p.partial ?? 0)),
    });
    expect(seen).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });
});
