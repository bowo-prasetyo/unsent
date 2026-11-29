import type { EncodableImageKind, FileKind } from '../../core/types';

/** Formats the canvas backend can write; anything else (GIF, BMP, AVIF) is written as PNG. */
export function outputFormatFor(input: FileKind, requested: string): EncodableImageKind {
  if (requested === 'png' || requested === 'jpeg' || requested === 'webp') return requested;
  return input === 'jpeg' || input === 'webp' || input === 'png' ? input : 'png';
}
