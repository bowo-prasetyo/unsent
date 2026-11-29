import { InlineExecutor, type Executor } from '../core/executor';
import { WorkerPoolExecutor } from '../core/worker/pool';
import { createRegistry } from '../modules';

/** App-wide singletons. Operations run in workers whenever the browser allows it. */
export const registry = createRegistry();

export const executor: Executor & { concurrency?: number } =
  typeof Worker !== 'undefined' ? new WorkerPoolExecutor() : new InlineExecutor(registry);
