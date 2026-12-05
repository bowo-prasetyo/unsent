import { tm, tmn } from '../i18n/messages';
import { opTitle } from '../i18n/opText';
import { AbortError, type Executor } from './executor';
import { paramErrors } from './params';
import { unusedStored } from './spill';
import type { OperationRegistry } from './registry';
import { ALL_KINDS, DYNAMIC, type FileKind, type OperationDef, type OutputKind, type ParamValues, type StudioFile } from './types';

export interface RecipeStep {
  opId: string;
  params: ParamValues;
}

/** A saved, reusable linear pipeline. Serializable as JSON. */
export interface Recipe {
  id: string;
  name: string;
  steps: RecipeStep[];
}

export interface StepCheck {
  ok: boolean;
  inputKinds: OutputKind[];
  outputKinds: OutputKind[];
  error?: string;
}

const unique = <T>(xs: T[]): T[] => [...new Set(xs)];

/** Operations that accept every kind of file (hash, rename, ZIP...). */
export const isUniversal = (op: OperationDef): boolean => ALL_KINDS.every((k) => op.accepts.includes(k));

/**
 * Whether an operation can take files of these kinds. A DYNAMIC kind (files
 * whose types are only known at run time) is accepted only by universal operations.
 */
export function acceptsKinds(op: OperationDef, kinds: readonly OutputKind[]): boolean {
  return kinds.every((k) => (k === DYNAMIC ? isUniversal(op) : op.accepts.includes(k)));
}

/** Kinds of files a step produces from one input kind. Identity on DYNAMIC stays DYNAMIC. */
function stepOutputKind(op: OperationDef, input: OutputKind, params: ParamValues): OutputKind {
  if (input !== DYNAMIC) return op.outputKind(input, params);
  const out = op.outputKind('unknown', params);
  return out === 'unknown' ? DYNAMIC : out;
}

const groupsAll = (op: OperationDef) => op.cardinality === 'all-to-one' || op.cardinality === 'all-to-many';

/**
 * Statically check a recipe against the kinds of files it will receive.
 * Each step must accept every kind the previous step can produce. Checking
 * happens before anything runs, so a 500-file batch never fails at step 3
 * for a reason we could have known up front.
 */
export function checkRecipe(registry: OperationRegistry, steps: RecipeStep[], inputKinds: FileKind[]): StepCheck[] {
  const results: StepCheck[] = [];
  let kinds: OutputKind[] = unique(inputKinds);
  let count = inputKinds.length;
  let broken = false;

  for (const step of steps) {
    const op = registry.get(step.opId);
    if (broken) {
      results.push({ ok: false, inputKinds: [], outputKinds: [], error: tm('tools.pipeline.previousError', 'A previous step has an error') });
      continue;
    }
    if (!op) {
      results.push({ ok: false, inputKinds: kinds, outputKinds: [], error: tm('tools.pipeline.unknownOp', 'Unknown operation "{{op}}"', { op: step.opId }) });
      broken = true;
      continue;
    }
    const error = stepError(op, step.params, kinds, count);
    if (error) {
      results.push({ ok: false, inputKinds: kinds, outputKinds: [], error });
      broken = true;
      continue;
    }
    const outputKinds =
      op.cardinality === 'all-to-one'
        ? [stepOutputKind(op, kinds[0] ?? 'unknown', step.params)]
        : unique(kinds.map((k) => stepOutputKind(op, k, step.params)));
    results.push({ ok: true, inputKinds: kinds, outputKinds });
    kinds = outputKinds;
    // all-to-one yields exactly one file; the "many" cardinalities make the count unknowable (0 = unknown).
    if (op.cardinality === 'all-to-one') count = 1;
    else if (op.cardinality !== 'each') count = 0;
  }
  return results;
}

function stepError(op: OperationDef, params: ParamValues, kinds: OutputKind[], count: number): string | null {
  if (kinds.includes(DYNAMIC) && !isUniversal(op)) {
    return tm('tools.pipeline.anyType', 'The previous step produces files of any type, so only operations that accept any file can follow. Use “Use as new input” to work on them by type.');
  }
  const unsupported = kinds.filter((k) => k !== DYNAMIC && !op.accepts.includes(k));
  if (unsupported.length) return tm('tools.pipeline.notAccepted', '{{title}} does not accept {{kinds}} files', { title: opTitle(op), kinds: unsupported.join(', ') });
  if (count > 0 && count < (op.minInputs ?? 1)) return tmn('tools.pipeline.needsFiles', '{{title}} needs at least {{count}} file', '{{title}} needs at least {{count}} files', op.minInputs ?? 1, { title: opTitle(op) });
  const errors = Object.values(paramErrors(op.params, params, op.id));
  return errors[0] ?? null;
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

export interface FileFailure {
  step: number;
  file: string;
  error: string;
}

export interface RunProgress {
  /** Progress of invocations still running, summed (each 0..1). Lets a single huge file show movement. */
  partial?: number;
  step: number;
  stepCount: number;
  done: number;
  total: number;
}

export interface RunOptions {
  signal?: AbortSignal;
  /** Max invocations in flight per step. Defaults to 4. */
  concurrency?: number;
  onProgress?: (p: RunProgress) => void;
  /** Write results to on-device storage under this session (see core/spill.ts). */
  spill?: string;
  /** Delete stored intermediate results once the next step has used them. */
  release?: (paths: string[]) => Promise<void>;
}

export interface RunResult {
  outputs: StudioFile[];
  failures: FileFailure[];
  warnings: string[];
}

/**
 * Run one step over a batch. Per-file failures are collected rather than
 * aborting the batch: one corrupt image should not cost the other 99.
 */
export async function runStep(
  registry: OperationRegistry,
  executor: Executor,
  step: RecipeStep,
  files: StudioFile[],
  options: RunOptions & { stepIndex?: number; stepCount?: number } = {},
): Promise<RunResult> {
  const op = registry.require(step.opId);
  const signal = options.signal ?? new AbortController().signal;
  const stepIndex = options.stepIndex ?? 0;
  const stepCount = options.stepCount ?? 1;
  const warnings = new Set<string>();
  const failures: FileFailure[] = [];

  const groups: StudioFile[][] = groupsAll(op) ? [files] : files.map((f) => [f]);
  const results: StudioFile[][] = new Array(groups.length);
  let done = 0;
  options.onProgress?.({ step: stepIndex, stepCount, done, total: groups.length });

  let next = 0;
  const inFlight = new Map<number, number>();
  const report = () => {
    let partial = 0;
    for (const f of inFlight.values()) partial += f;
    options.onProgress?.({ step: stepIndex, stepCount, done, total: groups.length, partial });
  };
  const worker = async () => {
    while (next < groups.length) {
      if (signal.aborted) throw new AbortError();
      const index = next++;
      const group = groups[index]!;
      try {
        inFlight.set(index, 0);
        const res = await executor.execute(
          op.id,
          group,
          step.params,
          signal,
          (f) => {
            inFlight.set(index, f);
            report();
          },
          options.spill ? { spill: options.spill } : undefined,
        );
        results[index] = res.outputs;
        res.warnings.forEach((w) => warnings.add(w));
      } catch (err) {
        if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) throw new AbortError();
        results[index] = [];
        const label = groupsAll(op) ? tmn('tools.pipeline.files', '{{count}} file', '{{count}} files', group.length) : group[0]!.name;
        failures.push({ step: stepIndex, file: label, error: err instanceof Error ? err.message : String(err) });
      }
      inFlight.delete(index);
      done++;
      report();
    }
  };

  const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, groups.length));
  await Promise.all(Array.from({ length: concurrency }, worker));
  // Preserve input order regardless of completion order.
  return { outputs: results.flat(), failures, warnings: [...warnings] };
}

export async function runRecipe(
  registry: OperationRegistry,
  executor: Executor,
  steps: RecipeStep[],
  files: StudioFile[],
  options: RunOptions = {},
): Promise<RunResult> {
  const checks = checkRecipe(registry, steps, files.map((f) => f.kind));
  const firstError = checks.find((c) => !c.ok);
  if (firstError) throw new Error(firstError.error);

  let current = files;
  const failures: FileFailure[] = [];
  const warnings = new Set<string>();
  for (const [i, step] of steps.entries()) {
    const res = await runStep(registry, executor, step, current, { ...options, stepIndex: i, stepCount: steps.length });
    failures.push(...res.failures);
    res.warnings.forEach((w) => warnings.add(w));
    // The previous step's results have been used; free their storage (never the user's own files).
    const unused = unusedStored(current, files, res.outputs);
    if (unused.length && options.release) await options.release(unused);
    current = res.outputs;
    if (current.length === 0) break;
  }
  return { outputs: current, failures, warnings: [...warnings] };
}
