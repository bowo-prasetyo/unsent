import { AbortError, type ExecuteOptions, type ExecuteResult, type Executor } from '../executor';
import type { ParamValues, StudioFile } from '../types';
import type { WorkerRequest, WorkerResponse } from './protocol';

interface Pending {
  resolve: (r: ExecuteResult) => void;
  reject: (e: Error) => void;
  worker: Worker;
  onProgress?: (fraction: number) => void;
}

/**
 * A small pool of operation workers. Files travel as Blobs, which are
 * passed by reference, so a 200 MB PDF is not copied to reach a worker.
 */
export class WorkerPoolExecutor implements Executor {
  private readonly workers: Worker[] = [];
  private readonly load = new Map<Worker, number>();
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;

  constructor(
    private readonly size = defaultPoolSize(),
    private readonly spawn: () => Worker = () =>
      new Worker(new URL('./operation.worker.ts', import.meta.url), { type: 'module', name: 'file-studio-op' }),
  ) {}

  get concurrency(): number {
    return this.size;
  }

  private pick(): Worker {
    if (this.workers.length < this.size) {
      const w = this.spawn();
      w.onmessage = (e: MessageEvent<WorkerResponse>) => this.onMessage(w, e.data);
      w.onerror = (e) => this.onCrash(w, e.message || 'Worker crashed');
      this.workers.push(w);
      this.load.set(w, 0);
      return w;
    }
    return this.workers.reduce((best, w) => (this.load.get(w)! < this.load.get(best)! ? w : best));
  }

  execute(opId: string, inputs: StudioFile[], params: ParamValues, signal: AbortSignal, onProgress?: (f: number) => void, options?: ExecuteOptions): Promise<ExecuteResult> {
    if (signal.aborted) return Promise.reject(new AbortError());
    const id = this.nextId++;
    const worker = this.pick();
    this.load.set(worker, this.load.get(worker)! + 1);
    return new Promise<ExecuteResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, worker, onProgress });
      const onAbort = () => {
        worker.postMessage({ type: 'cancel', id } satisfies WorkerRequest);
        this.settle(id)?.reject(new AbortError());
      };
      signal.addEventListener('abort', onAbort, { once: true });
      worker.postMessage({ type: 'run', id, opId, inputs, params, spill: options?.spill } satisfies WorkerRequest);
    });
  }

  private settle(id: number): Pending | undefined {
    const p = this.pending.get(id);
    if (!p) return undefined;
    this.pending.delete(id);
    this.load.set(p.worker, Math.max(0, this.load.get(p.worker)! - 1));
    return p;
  }

  private onMessage(_worker: Worker, msg: WorkerResponse): void {
    if (msg.type === 'progress') {
      this.pending.get(msg.id)?.onProgress?.(msg.fraction);
      return;
    }
    const p = this.settle(msg.id);
    if (!p) return;
    if (msg.type === 'done') p.resolve({ outputs: msg.outputs, warnings: msg.warnings });
    else {
      const err = msg.name === 'AbortError' ? new AbortError() : new Error(msg.error);
      p.reject(err);
    }
  }

  /** A crashed worker (often out-of-memory on a huge image) fails its jobs and is replaced. */
  private onCrash(worker: Worker, message: string): void {
    for (const [id, p] of [...this.pending]) {
      if (p.worker === worker) this.settle(id)?.reject(new Error(`${message}. The file may be too large for this device.`));
    }
    worker.terminate();
    this.workers.splice(this.workers.indexOf(worker), 1);
    this.load.delete(worker);
  }

  dispose(): void {
    this.workers.forEach((w) => w.terminate());
    this.workers.length = 0;
    for (const id of [...this.pending.keys()]) this.settle(id)?.reject(new AbortError());
  }
}

export function defaultPoolSize(): number {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
  // Leave a core for the UI; cap to bound peak memory with large images.
  return Math.max(1, Math.min(cores - 1, 4));
}
