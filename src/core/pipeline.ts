import { AbortError, type Executor } from './executor';
import { paramErrors } from './params';
import type { OperationRegistry } from './registry';
import type { FileKind, OperationDef, ParamValues, StudioFile } from './types';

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
  inputKinds: FileKind[];
  outputKinds: FileKind[];
  error?: string;
}

const unique = <T>(xs: T[]): T[] => [...new Set(xs)];

/**
 * Statically check a recipe against the kinds of files it will receive.
 * Each step must accept every kind the previous step can produce. Checking
 * happens before anything runs, so a 500-file batch never fails at step 3
 * for a reason we could have known up front.
 */
export function checkRecipe(registry: OperationRegistry, steps: RecipeStep[], inputKinds: FileKind[]): StepCheck[] {
  const results: StepCheck[] = [];
  let kinds = unique(inputKinds);
  let count = inputKinds.length;
  let broken = false;

  for (const step of steps) {
    const op = registry.get(step.opId);
    if (broken) {
      results.push({ ok: false, inputKinds: [], outputKinds: [], error: 'A previous step has an error' });
      continue;
    }
    if (!op) {
      results.push({ ok: false, inputKinds: kinds, outputKinds: [], error: `Unknown operation "${step.opId}"` });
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
        ? [op.outputKind(kinds[0]!, step.params)]
        : unique(kinds.map((k) => op.outputKind(k, step.params)));
    results.push({ ok: true, inputKinds: kinds, outputKinds });
    kinds = outputKinds;
    // Only all-to-one changes the count predictably; each-to-many may grow it.
    if (op.cardinality === 'all-to-one') count = 1;
  }
  return results;
}

function stepError(op: OperationDef, params: ParamValues, kinds: FileKind[], count: number): string | null {
  const unsupported = kinds.filter((k) => !op.accepts.includes(k));
  if (unsupported.length) return `${op.title} does not accept ${unsupported.join(', ')} files`;
  if (count > 0 && count < (op.minInputs ?? 1)) return `${op.title} needs at least ${op.minInputs} files`;
  const errors = Object.values(paramErrors(op.params, params));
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

  const groups: StudioFile[][] = op.cardinality === 'all-to-one' ? [files] : files.map((f) => [f]);
  const results: StudioFile[][] = new Array(groups.length);
  let done = 0;
  options.onProgress?.({ step: stepIndex, stepCount, done, total: groups.length });

  let next = 0;
  const worker = async () => {
    while (next < groups.length) {
      if (signal.aborted) throw new AbortError();
      const index = next++;
      const group = groups[index]!;
      try {
        const res = await executor.execute(op.id, group, step.params, signal);
        results[index] = res.outputs;
        res.warnings.forEach((w) => warnings.add(w));
      } catch (err) {
        if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) throw new AbortError();
        results[index] = [];
        const label = op.cardinality === 'all-to-one' ? `${group.length} files` : group[0]!.name;
        failures.push({ step: stepIndex, file: label, error: err instanceof Error ? err.message : String(err) });
      }
      done++;
      options.onProgress?.({ step: stepIndex, stepCount, done, total: groups.length });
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
    current = res.outputs;
    if (current.length === 0) break;
  }
  return { outputs: current, failures, warnings: [...warnings] };
}
