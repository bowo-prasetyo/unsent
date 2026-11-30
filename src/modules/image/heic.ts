import factory from 'libheif-js/libheif-wasm/libheif-bundle.mjs';

/**
 * HEIC decoding with libheif and libde265 (LGPL-3.0), compiled to
 * WebAssembly. Loaded only when a HEIC photo has to be decoded and the
 * browser can't do it itself (only Safari can), inside the worker that runs
 * the operation.
 *
 * libheif applies the photo's rotation and mirroring ('irot'/'imir'), so the
 * pixels come out upright. Colours are returned as stored: wide-gamut
 * (Display P3) photos are treated as sRGB, which looks very slightly less
 * saturated.
 */
let lib: ReturnType<typeof factory> | null = null;

export interface DecodedImage {
  width: number;
  height: number;
  /** RGBA, 4 bytes a pixel. */
  data: Uint8ClampedArray<ArrayBuffer>;
}

export async function decodeHeic(bytes: Uint8Array, name: string): Promise<DecodedImage> {
  lib ??= factory();
  let images: ReturnType<InstanceType<typeof lib.HeifDecoder>['decode']> = [];
  try {
    images = new lib.HeifDecoder().decode(bytes);
    const image = images.find((i) => i.is_primary()) ?? images[0];
    if (!image) throw new Error('it contains no image');
    const width = image.get_width();
    const height = image.get_height();
    const data = new Uint8ClampedArray(width * height * 4);
    await new Promise<void>((resolve, reject) =>
      image.display({ data, width, height }, (result) => (result ? resolve() : reject(new Error('it could not be decoded')))),
    );
    return { width, height, data };
  } catch (err) {
    throw new Error(`"${name}" could not be read as a HEIC photo: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    for (const i of images) i.free();
  }
}
