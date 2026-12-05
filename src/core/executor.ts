import { tm, tmn } from '../i18n/messages';
import { opTitle } from '../i18n/opText';
import { resolveParams } from './params';
import type { OperationRegistry } from './registry';
import { memoryWriter, normaliseStored, spillingOutputFactory, spillOutputs, type SpillTarget } from './spill';
import type { ParamValues, StudioFile } from './types';

export interface ExecuteOptions {
  /**
   * Write outputs to on-device storage under this session's folder instead of
   * keeping them in memory (see core/spill.ts). Executors that cannot spill ignore it.
   */
  spill?: string;
}

export interface ExecuteResult {
  outputs: StudioFile[];
  warnings: string[];
}

/**
 * Runs a single operation invocation. The batch runner and pipelines only
 * talk to this interface, so the same code runs inline (tests, small jobs)
 * or on a pool of Web Workers (the app).
 */
export interface Executor {
  /** `onProgress` receives 0..1 for this invocation (e.g. bytes hashed of a 4 GB file). */
  execute(
    opId: string,
    inputs: StudioFile[],
    params: ParamValues,
    signal: AbortSignal,
    onProgress?: (fraction: number) => void,
    options?: ExecuteOptions,
  ): Promise<ExecuteResult>;
  dispose?(): void;
}

export class AbortError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'AbortError';
  }
}

export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new AbortError();
}

/** Execute an operation on the current thread. Used by tests and by the worker itself. */
export async function executeInline(
  registry: OperationRegistry,
  opId: string,
  inputs: StudioFile[],
  params: ParamValues,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
  spill?: SpillTarget,
): Promise<ExecuteResult> {
  const op = registry.require(opId);
  const resolved = resolveParams(op.params, params, op.id);
  for (const input of inputs) {
    if (!op.accepts.includes(input.kind)) {
      throw new Error(tm('tools.code.executor.process', '{{title}} cannot process "{{name}}" ({{kind}})', { title: opTitle(op), name: input.name, kind: input.kind }));
    }
  }
  if (inputs.length < (op.minInputs ?? 1)) {
    throw new Error(tmn('tools.code.executor.needsFiles', '{{title}} needs at least {{count}} file', '{{title}} needs at least {{count}} files', op.minInputs ?? 1, { title: opTitle(op) }));
  }
  throwIfAborted(signal);
  const warnings: string[] = [];
  const warn = (m: string) => void (warnings.includes(m) || warnings.push(m));
  const outputs = await op.run(inputs, resolved, {
    signal,
    progress: (f) => onProgress?.(Math.min(1, Math.max(0, f))),
    warn,
    output: spill ? spillingOutputFactory(spill, warn) : async () => memoryWriter(),
  });
  throwIfAborted(signal);
  return { outputs: spill ? await spillOutputs(inputs, outputs, spill, warn) : normaliseStored(inputs, outputs), warnings };
}

export class InlineExecutor implements Executor {
  /** `spillTarget` makes spilling testable without a browser: it maps a session to where files go. */
  constructor(
    private readonly registry: OperationRegistry,
    private readonly spillTarget?: (session: string) => SpillTarget,
  ) {}

  execute(opId: string, inputs: StudioFile[], params: ParamValues, signal: AbortSignal, onProgress?: (f: number) => void, options?: ExecuteOptions): Promise<ExecuteResult> {
    const target = options?.spill && this.spillTarget ? this.spillTarget(options.spill) : undefined;
    return executeInline(this.registry, opId, inputs, params, signal, onProgress, target);
  }
}
