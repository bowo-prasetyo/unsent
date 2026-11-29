import type { FileKind, OperationDef, StudioFile } from './types';

/** Helpers for tests. Not imported by application code. */
export const textFile = (name: string, text: string, kind: FileKind = 'unknown'): StudioFile => ({
  name,
  kind,
  blob: new Blob([text]),
});

export const readText = (f: StudioFile): Promise<string> => f.blob.text();

/** A trivial operation for exercising the registry and pipeline. */
export function fakeOp(overrides: Partial<OperationDef> & Pick<OperationDef, 'id'>): OperationDef {
  return {
    module: overrides.id.split('.')[0]!,
    title: overrides.id,
    description: '',
    keywords: [],
    accepts: ['unknown'],
    cardinality: 'each',
    params: [],
    outputKind: (k) => k,
    run: async (inputs) => inputs,
    ...overrides,
  };
}
