import type { ParamValues, StudioFile } from '../types';

export type WorkerRequest =
  | { type: 'run'; id: number; opId: string; inputs: StudioFile[]; params: ParamValues; spill?: string }
  | { type: 'cancel'; id: number };

export type WorkerResponse =
  | { type: 'progress'; id: number; fraction: number }
  | { type: 'done'; id: number; outputs: StudioFile[]; warnings: string[] }
  | { type: 'error'; id: number; error: string; name: string };
