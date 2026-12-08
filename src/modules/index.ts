import { OperationRegistry } from '../core/registry';
import { archiveOperations } from './archive/operations';
import { dataOperations } from './data/operations';
import { fileOperations } from './files/operations';
import { imageOperations } from './image/operations';
import { pdfOperations } from './pdf/operations';
import { videoOperations } from './video/operations';

/** Every module registers here. Adding a module is one line. */
export function createRegistry(): OperationRegistry {
  return new OperationRegistry().register(...pdfOperations, ...imageOperations, ...videoOperations, ...archiveOperations, ...dataOperations, ...fileOperations);
}

export const MODULES = [
  { id: 'pdf', title: 'PDF' },
  { id: 'image', title: 'Images' },
  { id: 'video', title: 'Video' },
  { id: 'audio', title: 'Audio' },
  { id: 'archive', title: 'Archives' },
  { id: 'data', title: 'Data' },
  { id: 'file', title: 'Files' },
] as const;
