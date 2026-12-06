/// <reference lib="webworker" />
import { PSEUDO, setCodeLanguage, type Messages } from '../../i18n/messages';
import { setLocale } from '../../i18n/locale';
import { createRegistry } from '../../modules';
import { setSvgRenderer } from '../../modules/image/svgRender';
import { executeInline } from '../executor';
import { opfsSpillTarget } from './opfsSpill';
import type { WorkerRequest, WorkerResponse } from './protocol';

const registry = createRegistry();
const controllers = new Map<number, AbortController>();
const post = (msg: WorkerResponse) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);

// SVGs are drawn by the page, which can; the worker waits for the bitmap.
const svgRequests = new Map<number, { resolve: (b: ImageBitmap) => void; reject: (e: Error) => void }>();
let nextSvgRequest = 1;
setSvgRenderer(
  (svg, width, height) =>
    new Promise<ImageBitmap>((resolve, reject) => {
      const request = nextSvgRequest++;
      svgRequests.set(request, { resolve, reject });
      post({ type: 'render-svg', request, svg, width, height });
    }),
);

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (msg.type === 'cancel') {
    controllers.get(msg.id)?.abort();
    return;
  }
  if (msg.type === 'svg-rendered') {
    const pending = svgRequests.get(msg.request);
    svgRequests.delete(msg.request);
    if (msg.bitmap) pending?.resolve(msg.bitmap);
    else pending?.reject(new Error(msg.error));
    return;
  }
  if (msg.type === 'language') {
    setLocale(msg.locale);
    setCodeLanguage(msg.lang, msg.messages as Messages | undefined, msg.lang === PSEUDO ? (await import('../../i18n/pseudo')).pseudo : undefined);
    return;
  }
  const controller = new AbortController();
  controllers.set(msg.id, controller);
  try {
    // Throttle progress messages: at most one per percent and per 100 ms.
    let lastFraction = 0;
    let lastTime = 0;
    const onProgress = (fraction: number) => {
      const now = Date.now();
      if (fraction - lastFraction < 0.01 && now - lastTime < 100 && fraction < 1) return;
      lastFraction = fraction;
      lastTime = now;
      post({ type: 'progress', id: msg.id, fraction });
    };
    const { outputs, warnings } = await executeInline(registry, msg.opId, msg.inputs, msg.params, controller.signal, onProgress, msg.spill ? opfsSpillTarget(msg.spill) : undefined);
    post({ type: 'done', id: msg.id, outputs, warnings });
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err));
    post({ type: 'error', id: msg.id, error: e.message, name: e.name });
  } finally {
    controllers.delete(msg.id);
  }
};
