import { codeLanguage, tm } from '../../i18n/messages';
import { locale } from '../../i18n/locale';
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
  /** The language each worker was last told, so it is told again only when it changes. */
  private readonly told = new Map<Worker, string>();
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
      w.onerror = (e) => this.onCrash(w, e.message || tm('tools.code.pool.crashed', 'The worker stopped unexpectedly'));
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
    this.tell(worker);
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

  /** Send the worker the current language, when it differs from what it was last sent. */
  private tell(worker: Worker) {
    const { lang, messages } = codeLanguage();
    const said = `${lang} ${locale()}`;
    if (this.told.get(worker) === said) return;
    this.told.set(worker, said);
    const forWorker = messages ? { tools: messages.tools, ops: messages.ops } : undefined;
    worker.postMessage({ type: 'language', lang, messages: forWorker, locale: locale() } satisfies WorkerRequest);
  }

  private settle(id: number): Pending | undefined {
    const p = this.pending.get(id);
    if (!p) return undefined;
    this.pending.delete(id);
    this.load.set(p.worker, Math.max(0, this.load.get(p.worker)! - 1));
    return p;
  }

  private onMessage(worker: Worker, msg: WorkerResponse): void {
    if (msg.type === 'render-svg') {
      void this.renderSvg(worker, msg);
      return;
    }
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

  /** Draw an SVG for a worker, which cannot (modules/image/svgRender.ts), and send it the bitmap. */
  private async renderSvg(worker: Worker, msg: Extract<WorkerResponse, { type: 'render-svg' }>): Promise<void> {
    try {
      const { renderSvgInPage } = await import('../../modules/image/svgRender');
      const bitmap = await renderSvgInPage(msg.svg, msg.width, msg.height);
      worker.postMessage({ type: 'svg-rendered', request: msg.request, bitmap } satisfies WorkerRequest, [bitmap]);
    } catch (err) {
      worker.postMessage({ type: 'svg-rendered', request: msg.request, error: err instanceof Error ? err.message : String(err) } satisfies WorkerRequest);
    }
  }

  /** A crashed worker (often out-of-memory on a huge image) fails its jobs and is replaced. */
  private onCrash(worker: Worker, message: string): void {
    for (const [id, p] of [...this.pending]) {
      if (p.worker === worker) this.settle(id)?.reject(new Error(tm('tools.code.pool.fileMayToo', '{{message}}. The file may be too large for this device.', { message })));
    }
    worker.terminate();
    this.workers.splice(this.workers.indexOf(worker), 1);
    this.load.delete(worker);
    this.told.delete(worker);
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
