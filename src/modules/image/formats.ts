import type { EncodableImageKind, FileKind } from '../../core/types';

/** The format to write. "same" keeps the input format when it can be written; GIF and BMP become PNG. */
export function outputFormatFor(input: FileKind, requested: string): EncodableImageKind {
  if (requested === 'png' || requested === 'jpeg' || requested === 'webp' || requested === 'avif') return requested;
  return input === 'jpeg' || input === 'webp' || input === 'png' || input === 'avif' ? input : 'png';
}
