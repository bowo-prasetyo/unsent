/**
 * WebAssembly image encoders (jSquash builds of MozJPEG, libwebp, libavif and
 * OxiPNG). Compared with the browser's built-in canvas encoders they:
 *  - make smaller files at the same visual quality (MozJPEG, OxiPNG),
 *  - give the same result in every browser (Safari's canvas cannot write WebP),
 *  - add AVIF output, which no browser canvas can write.
 * They are slower than the built-in encoders, so they are used when the user
 * asks for the smallest files, for AVIF, or when the browser cannot encode a
 * format. Each codec is a separate lazily-loaded WASM module (0.2–3.5 MB).
 */

export type WasmFormat = 'jpeg' | 'webp' | 'avif' | 'png';

export interface RawImage {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

const u8 = (buffer: ArrayBuffer) => new Uint8Array(buffer);

/** Encode RGBA pixels. `quality` is 0..1 (ignored for PNG, which is lossless). */
export async function encodeWasm(format: WasmFormat, image: RawImage, quality: number): Promise<Uint8Array> {
  const q = Math.round(Math.min(1, Math.max(0, quality)) * 100);
  const img = image as unknown as ImageData;
  switch (format) {
    case 'jpeg': {
      const { default: encode } = await import('@jsquash/jpeg/encode');
      return u8(await encode(img, { quality: q, progressive: true, optimize_coding: true }));
    }
    case 'webp': {
      const { default: encode } = await import('@jsquash/webp/encode');
      return u8(await encode(img, { quality: q, method: 4 }));
    }
    case 'avif': {
      const { default: encode } = await import('@jsquash/avif/encode');
      // speed 6 is libavif's balance of size and time; lower is smaller but much slower.
      return u8(await encode(img, { quality: q, speed: 6 }));
    }
    case 'png': {
      const { default: optimise } = await import('@jsquash/oxipng/optimise');
      // OxiPNG only accepts raw pixels as a real ImageData instance.
      const input = image instanceof ImageData ? image : new ImageData(image.data, image.width, image.height);
      return u8(await optimise(input, { level: 2 }));
    }
  }
}
