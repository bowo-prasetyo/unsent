import { resolveParams } from './params';
import type { OperationRegistry } from './registry';
import type { ParamValues, StudioFile } from './types';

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
): Promise<ExecuteResult> {
  const op = registry.require(opId);
  const resolved = resolveParams(op.params, params);
  for (const input of inputs) {
    if (!op.accepts.includes(input.kind)) {
      throw new Error(`${op.title} cannot process "${input.name}" (${input.kind})`);
    }
  }
  if (inputs.length < (op.minInputs ?? 1)) {
    throw new Error(`${op.title} needs at least ${op.minInputs ?? 1} file(s)`);
  }
  throwIfAborted(signal);
  const warnings: string[] = [];
  const outputs = await op.run(inputs, resolved, {
    signal,
    progress: (f) => onProgress?.(Math.min(1, Math.max(0, f))),
    warn: (m) => warnings.push(m),
  });
  throwIfAborted(signal);
  return { outputs, warnings };
}

export class InlineExecutor implements Executor {
  constructor(private readonly registry: OperationRegistry) {}

  execute(opId: string, inputs: StudioFile[], params: ParamValues, signal: AbortSignal, onProgress?: (f: number) => void): Promise<ExecuteResult> {
    return executeInline(this.registry, opId, inputs, params, signal, onProgress);
  }
}
