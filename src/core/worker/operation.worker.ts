/// <reference lib="webworker" />
import { createRegistry } from '../../modules';
import { executeInline } from '../executor';
import type { WorkerRequest, WorkerResponse } from './protocol';

const registry = createRegistry();
const controllers = new Map<number, AbortController>();
const post = (msg: WorkerResponse) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (msg.type === 'cancel') {
    controllers.get(msg.id)?.abort();
    return;
  }
  const controller = new AbortController();
  controllers.set(msg.id, controller);
  try {
    const { outputs, warnings } = await executeInline(registry, msg.opId, msg.inputs, msg.params, controller.signal);
    post({ type: 'done', id: msg.id, outputs, warnings });
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err));
    post({ type: 'error', id: msg.id, error: e.message, name: e.name });
  } finally {
    controllers.delete(msg.id);
  }
};
