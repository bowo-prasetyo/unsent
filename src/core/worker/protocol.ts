import type { ParamValues, StudioFile } from '../types';

export type WorkerRequest =
  | { type: 'run'; id: number; opId: string; inputs: StudioFile[]; params: ParamValues; spill?: string }
  | { type: 'cancel'; id: number }
  /** The interface language and its translations of the operations' messages, so errors and warnings are in it; the locale numbers are written for. */
  | { type: 'language'; lang: string; messages?: unknown; locale: string };

export type WorkerResponse =
  | { type: 'progress'; id: number; fraction: number }
  | { type: 'done'; id: number; outputs: StudioFile[]; warnings: string[] }
  | { type: 'error'; id: number; error: string; name: string };
