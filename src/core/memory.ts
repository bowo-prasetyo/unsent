/**
 * Memory pre-flight: estimate how much memory a job will need before it runs,
 * compare it with what this device is likely to allow, and run fewer files in
 * parallel when that keeps the job within budget.
 *
 * Browsers don't expose free memory, and a tab that runs out simply crashes,
 * so these are deliberately conservative, documented heuristics (§5.2 of the
 * spec), not measurements.
 */
import { tmn } from '../i18n/messages';
import type { OperationRegistry } from './registry';
import type { RecipeStep } from './pipeline';
import type { FileKind, OperationDef, ParamValues } from './types';

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** What pre-flight knows about an input without decoding it. */
export interface InputInfo {
  name: string;
  kind: FileKind;
  size: number;
  /** Width × height, for images (read from the file header). */
  pixels?: number;
  width?: number;
  height?: number;
  /** Total uncompressed size of a ZIP/XLSX's entries (from its central directory). */
  uncompressed?: number;
}

export interface Budget {
  /** Memory this tab can probably use for processing. */
  bytes: number;
  /** How it was worked out, for the message shown to the user. */
  basis: 'device' | 'assumed';
  /** Largest canvas (in pixels) this browser can draw. */
  maxCanvasPixels: number;
}

export interface DeviceEnv {
  deviceMemory?: number;
  jsHeapSizeLimit?: number;
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
}

const IOS_CANVAS_PIXELS = 16_777_216; // 4096 × 4096: Safari's limit on iPhone/iPad
const DESKTOP_CANVAS_PIXELS = 268_435_456; // Chromium's limit (Firefox allows a bit more)

export const isAppleMobile = (env: DeviceEnv): boolean =>
  /iP(hone|ad|od)/.test(env.userAgent ?? '') || (env.platform === 'MacIntel' && (env.maxTouchPoints ?? 0) > 1);

/**
 * `navigator.deviceMemory` (Chromium) reports RAM in GB, rounded and capped at
 * 8. A single tab can realistically use about a quarter of that before the
 * browser or OS steps in. Where nothing is reported (Safari, Firefox), assume
 * 2 GB on computers and 1 GB on iPhone/iPad.
 */
export function deviceBudget(env: DeviceEnv): Budget {
  const ios = isAppleMobile(env);
  const maxCanvasPixels = ios ? IOS_CANVAS_PIXELS : DESKTOP_CANVAS_PIXELS;
  if (env.deviceMemory && env.deviceMemory > 0) {
    let bytes = env.deviceMemory * GB * 0.25;
    if (env.jsHeapSizeLimit) bytes = Math.min(bytes, env.jsHeapSizeLimit * 0.75);
    return { bytes: Math.max(bytes, 128 * MB), basis: 'device', maxCanvasPixels };
  }
  return { bytes: ios ? 1 * GB : 2 * GB, basis: 'assumed', maxCanvasPixels };
}

/** Defaults when an operation doesn't describe its own memory use. */
function defaultEstimate(op: OperationDef, inputs: InputInfo[]): number {
  const sum = inputs.reduce((n, i) => n + i.size, 0);
  return op.cardinality === 'all-to-one' || op.cardinality === 'all-to-many' ? sum * 3 : (inputs[0]?.size ?? 0) * 3;
}

export const estimateInvocation = (op: OperationDef, inputs: InputInfo[], params: ParamValues): number =>
  Math.max(0, op.memory ? op.memory(inputs, params) : defaultEstimate(op, inputs));

export type Level = 'ok' | 'caution' | 'high';

export interface Assessment {
  level: Level;
  /** Estimated peak with `concurrency` invocations in flight. */
  peak: number;
  budget: Budget;
  /** Parallel invocations that fit the budget (1 to the requested concurrency). */
  concurrency: number;
  requestedConcurrency: number;
  /** The single most demanding file, when one stands out. */
  largest?: { name: string; bytes: number };
  /** Images too large for this browser's canvas: these will fail. */
  canvasTooLarge: InputInfo[];
}

/**
 * Assess a recipe against the budget. Later steps are estimated from the
 * original inputs, which is conservative for steps that shrink files.
 */
export function assess(
  registry: OperationRegistry,
  steps: RecipeStep[],
  inputs: InputInfo[],
  budget: Budget,
  requestedConcurrency: number,
): Assessment {
  let peak = 0;
  let concurrency = Math.max(1, requestedConcurrency);
  let largest: Assessment['largest'];
  const canvasTooLarge = new Map<string, InputInfo>();

  for (const step of steps) {
    const op = registry.get(step.opId);
    if (!op || inputs.length === 0) continue;
    const perFile = op.cardinality === 'each' || op.cardinality === 'each-to-many';
    if (op.requiresDom) {
      for (const i of inputs) if (i.pixels && i.pixels > budget.maxCanvasPixels) canvasTooLarge.set(i.name, i);
    }
    if (!perFile) {
      const bytes = estimateInvocation(op, inputs, step.params);
      peak = Math.max(peak, bytes);
      if (!largest || bytes > largest.bytes) largest = { name: inputs.length === 1 ? inputs[0]!.name : tmn('tools.code.memory.together', '{{count}} file together', '{{count}} files together', inputs.length), bytes };
      continue;
    }
    // Per-file: the worst case is the largest files running at the same time.
    const costs = inputs.map((i) => ({ name: i.name, bytes: estimateInvocation(op, [i], step.params) })).sort((a, b) => b.bytes - a.bytes);
    if (costs[0] && (!largest || costs[0].bytes > largest.bytes)) largest = costs[0];
    // Lower parallelism until the largest files in flight together fit the budget.
    const fits = (c: number) => costs.slice(0, c).reduce((n, x) => n + x.bytes, 0) <= budget.bytes;
    while (concurrency > 1 && !fits(concurrency)) concurrency--;
    peak = Math.max(peak, costs.slice(0, concurrency).reduce((n, x) => n + x.bytes, 0));
  }

  const level: Level = canvasTooLarge.size > 0 || peak > budget.bytes ? 'high' : peak > budget.bytes * 0.6 ? 'caution' : 'ok';
  return { level, peak, budget, concurrency, requestedConcurrency: Math.max(1, requestedConcurrency), largest, canvasTooLarge: [...canvasTooLarge.values()] };
}

export function formatBytesShort(n: number): string {
  if (n >= GB) return `${(n / GB).toFixed(n >= 10 * GB ? 0 : 1)} GB`;
  return `${Math.max(1, Math.round(n / MB))} MB`;
}
