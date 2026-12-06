import type { EncodableImageKind, FileKind } from '../../core/types';

/**
 * The format to write. "same" keeps the input format when it can be written;
 * GIF, BMP and SVG become PNG, and HEIC photos become JPEG (HEIC can be read, not written).
 */
export function outputFormatFor(input: FileKind, requested: string): EncodableImageKind {
  if (requested === 'png' || requested === 'jpeg' || requested === 'webp' || requested === 'avif') return requested;
  if (input === 'heic') return 'jpeg';
  return input === 'jpeg' || input === 'webp' || input === 'png' || input === 'avif' ? input : 'png';
}
