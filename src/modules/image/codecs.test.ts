import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { detectKindFromBytes } from '../../core/detect';
import { encodeWasm, type RawImage } from './codecs';
import { readImageSize } from './imageInfo';

// In the browser each codec fetches its .wasm next to its script. In Node we compile the
// same files from node_modules and hand them over, exercising the exact code the app runs.
const require = createRequire(import.meta.url);
const pkgDir = (name: string) => dirname(require.resolve(`${name}/package.json`));
const wasm = (name: string, file: string) => WebAssembly.compile(readFileSync(join(pkgDir(name), file)));

beforeAll(async () => {
  // OxiPNG checks `instanceof ImageData`, which Node lacks.
  (globalThis as { ImageData?: unknown }).ImageData ??= class {
    constructor(
      public data: Uint8ClampedArray,
      public width: number,
      public height: number,
    ) {}
  };
  const [{ init: jpeg }, { init: webp }, { init: avif }, { init: oxipng }] = await Promise.all([
    import('@jsquash/jpeg/encode'),
    import('@jsquash/webp/encode'),
    import('@jsquash/avif/encode'),
    import('@jsquash/oxipng/optimise'),
  ]);
  await Promise.all([
    jpeg(await wasm('@jsquash/jpeg', 'codec/enc/mozjpeg_enc.wasm')),
    webp(await wasm('@jsquash/webp', 'codec/enc/webp_enc_simd.wasm')),
    avif(await wasm('@jsquash/avif', 'codec/enc/avif_enc.wasm')),
    oxipng(await wasm('@jsquash/oxipng', 'codec/pkg/squoosh_oxipng_bg.wasm')),
  ]);
}, 30_000);

function gradient(width: number, height: number): RawImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data.set([(x * 255) / width, (y * 255) / height, 128, 255], i);
    }
  }
  return { data, width, height };
}

describe('WASM encoders', () => {
  it.each(['jpeg', 'webp', 'avif', 'png'] as const)('%s: valid file with the right size', async (format) => {
    const bytes = await encodeWasm(format, gradient(64, 48), 0.8);
    expect(detectKindFromBytes(bytes)).toBe(format);
    expect(readImageSize(bytes)).toEqual({ width: 64, height: 48 });
  }, 30_000);

  it('quality changes the size of lossy output', async () => {
    const img = gradient(128, 128);
    const low = await encodeWasm('jpeg', img, 0.3);
    const high = await encodeWasm('jpeg', img, 0.95);
    expect(low.length).toBeLessThan(high.length);
  });
});
