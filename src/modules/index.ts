import { OperationRegistry } from '../core/registry';
import { imageOperations } from './image/operations';
import { pdfOperations } from './pdf/operations';

/** Every module registers here. Adding a module is one line. */
export function createRegistry(): OperationRegistry {
  return new OperationRegistry().register(...pdfOperations, ...imageOperations);
}

export const MODULES = [
  { id: 'pdf', title: 'PDF' },
  { id: 'image', title: 'Images' },
] as const;
