import type { StudioFile } from '../../core/types';

/**
 * Decode an image into a bitmap, upright. Uses the browser's own decoder,
 * and for HEIC photos, which only Safari can decode, falls back to libheif.
 */
export async function decodeImage(input: StudioFile, options?: ImageBitmapOptions): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(input.blob, options);
  } catch (err) {
    if (input.kind !== 'heic') throw new Error(`"${input.name}" could not be decoded as an image`, { cause: err });
  }
  const { decodeHeic } = await import('./heic');
  const { width, height, data } = await decodeHeic(new Uint8Array(await input.blob.arrayBuffer()), input.name);
  return createImageBitmap(new ImageData(data, width, height));
}
