import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import decode, { init as initDecoder } from '@jsquash/jpeg/decode';
import encode, { init as initEncoder } from '@jsquash/jpeg/encode';
import { compare, greyGrid, groupDuplicates, likeness, perceptualSignature, within, TOLERANCE, type Fingerprint } from './duplicates';

type Paint = (x: number, y: number) => [number, number, number, number];

/** A picture drawn by a function of position in 0–1, at any size: the same "photo" at different sizes. */
function draw(width: number, height: number, paint: Paint): Uint8ClampedArray {
  const px = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) px.set(paint((x + 0.5) / width, (y + 0.5) / height), (y * width + x) * 4);
  return px;
}

/** Noise of ± amount per channel, as recompressing adds. Seeded, so tests repeat. */
function noisy(px: Uint8ClampedArray, amount: number, seed = 7): Uint8ClampedArray {
  const out = new Uint8ClampedArray(px);
  for (let i = 0; i < out.length; i++) {
    if (i % 4 === 3) continue;
    seed = (seed * 16807) % 2147483647;
    out[i] = out[i]! + ((seed % (2 * amount + 1)) - amount);
  }
  return out;
}

// A product photo: a red box and a blue disc on a light gradient.
const product: Paint = (x, y) => {
  if (x > 0.2 && x < 0.5 && y > 0.3 && y < 0.8) return [200, 30, 30, 255];
  if ((x - 0.72) ** 2 + (y - 0.4) ** 2 < 0.02) return [30, 60, 200, 255];
  const g = 230 - 40 * y;
  return [g, g, g, 255];
};
// Another photo: stripes and a green square.
const other: Paint = (x, y) => {
  if (x > 0.55 && x < 0.9 && y > 0.1 && y < 0.45) return [40, 170, 60, 255];
  const g = Math.floor(x * 6) % 2 ? 200 : 90;
  return [g, g - 20, g - 40, 255];
};
// The product photo a moment later: moved slightly.
const retake: Paint = (x, y) => product(x - 0.035, y + 0.025);

function print(px: Uint8ClampedArray, width: number, height: number, sha256 = Math.random().toString(36)): Fingerprint {
  const { grey, colour } = greyGrid(px, width, height);
  const { signature, flat } = perceptualSignature(grey);
  return { sha256, signature, colour, flat, width, height, bytes: px.length };
}

describe('perceptual signature', () => {
  const original = print(draw(1200, 900, product), 1200, 900);

  it('barely changes when a photo is resized or recompressed', () => {
    const small = print(draw(400, 300, product), 400, 300);
    const tiny = print(draw(120, 90, product), 120, 90);
    const recompressed = print(noisy(draw(1200, 900, product), 12), 1200, 900);
    for (const copy of [small, tiny, recompressed]) {
      expect(likeness(original.signature!, copy.signature!)).toBeGreaterThan(0.99);
      expect(compare(original, copy)).toBe('same');
    }
  });

  it('is far from another photo’s', () => {
    expect(likeness(original.signature!, print(draw(1200, 900, other), 1200, 900).signature!)).toBeLessThan(0.5);
    expect(compare(original, print(draw(1200, 900, other), 1200, 900))).toBeNull();
  });

  it('calls a slightly moved retake similar, not the same picture', () => {
    expect(compare(original, print(draw(1200, 900, retake), 1200, 900))).toBe('similar');
  });

  it('does not call a black-and-white copy, a stretched copy or a crop the same picture', () => {
    const grey: Paint = (x, y) => {
      const [r, g, b] = product(x, y);
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      return [l, l, l, 255];
    };
    // Its grey levels are the photo's: only the colour tells it apart.
    expect(compare(original, print(draw(1200, 900, grey), 1200, 900))).toBe('similar');
    expect(compare(original, print(draw(1200, 600, product), 1200, 600))).toBeNull();
    const crop: Paint = (x, y) => product(0.1 + x * 0.6, 0.1 + y * 0.6);
    expect(compare(original, print(draw(1200, 900, crop), 1200, 900))).toBeNull();
    // A slight crop is a near-identical shot.
    const trimmed: Paint = (x, y) => product(0.05 + x * 0.9, 0.05 + y * 0.9);
    expect(compare(original, print(draw(1200, 900, trimmed), 1200, 900))).toBe('similar');
  });

  it('matches plain pictures by their colour alone', () => {
    const white = print(draw(300, 300, () => [255, 255, 255, 255]), 300, 300);
    const whiteNoisy = print(noisy(draw(600, 600, () => [252, 252, 252, 255]), 2), 600, 600);
    const grey = print(draw(300, 300, () => [128, 128, 128, 255]), 300, 300);
    expect(white.flat).toBe(true);
    expect(original.flat).toBe(false);
    expect(compare(white, whiteNoisy)).toBe('same');
    expect(compare(white, grey)).toBeNull();
    // A plain picture is never a copy of a photo, whatever its hash.
    expect(compare(white, original)).toBeNull();
  });

  it('counts transparent pixels as white', () => {
    const clear = greyGrid(draw(64, 64, () => [0, 0, 0, 0]), 64, 64);
    expect(clear.colour).toEqual([255, 255, 255]);
    expect(clear.grey[0]).toBeCloseTo(255);
  });

  it('always matches identical files, even when they cannot be decoded', () => {
    const a: Fingerprint = { sha256: 'abc', signature: null, colour: [0, 0, 0], flat: false, width: 0, height: 0, bytes: 10 };
    expect(compare(a, { ...a })).toBe('exact');
    expect(compare(a, { ...a, sha256: 'def' })).toBeNull();
  });
});

describe('groups of copies', () => {
  const big = print(draw(1200, 900, product), 1200, 900, 'big');
  const small = print(draw(400, 300, product), 400, 300, 'small');
  const unrelated = print(draw(800, 600, other), 800, 600, 'other');
  const again = { ...small };
  const moved = print(draw(1200, 900, retake), 1200, 900, 'moved');

  it('groups copies and keeps the largest', () => {
    const groups = groupDuplicates([small, unrelated, big, again], 'same', 'largest');
    expect(groups).toEqual([{ members: [0, 2, 3], keep: 2 }]);
  });

  it('or the first in the list', () => {
    expect(groupDuplicates([small, unrelated, big, again], 'same', 'first')).toEqual([{ members: [0, 2, 3], keep: 0 }]);
  });

  it('prefers the larger file among photos of the same size, then the first', () => {
    const lighter = { ...big, sha256: 'light', bytes: big.bytes - 1 };
    expect(groupDuplicates([lighter, big], 'same', 'largest')[0]!.keep).toBe(1);
    expect(groupDuplicates([{ ...big, sha256: 'x' }, big], 'same', 'largest')[0]!.keep).toBe(0);
  });

  it('finds only identical files, or also near-identical shots, as asked', () => {
    expect(groupDuplicates([small, big, again], 'exact', 'largest')).toEqual([{ members: [0, 2], keep: 0 }]);
    expect(groupDuplicates([big, moved], 'same', 'largest')).toEqual([]);
    expect(groupDuplicates([big, moved], 'similar', 'largest')).toEqual([{ members: [0, 1], keep: 0 }]);
  });

  it('finds nothing among different photos', () => {
    expect(groupDuplicates([big, unrelated], 'similar', 'largest')).toEqual([]);
  });

  it('orders match settings from strict to loose', () => {
    expect(within('exact', 'same')).toBe(true);
    expect(within('similar', 'same')).toBe(false);
    expect(within('same', 'exact')).toBe(false);
  });
});

/** Box-average RGBA pixels by a whole factor: a resized copy. */
function shrink(px: Uint8ClampedArray, width: number, height: number, k: number) {
  const w = Math.floor(width / k);
  const h = Math.floor(height / k);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) sum += px[((y * k + j) * width + x * k + i) * 4 + c]!;
        out[(y * w + x) * 4 + c] = sum / (k * k);
      }
  return { data: out, width: w, height: h };
}

describe('on real photos (the corpus)', () => {
  it('copies resized and recompressed are the same picture, and different photos are not even similar', async () => {
    const wasm = (path: string) => WebAssembly.compile(readFileSync(`node_modules/@jsquash/jpeg/codec/${path}`));
    await initDecoder(await wasm('dec/mozjpeg_dec.wasm'));
    await initEncoder(await wasm('enc/mozjpeg_enc.wasm'));
    const files = [
      ...readdirSync('test/corpus/camera').map((f) => `test/corpus/camera/${f}`),
      ...readdirSync('test/corpus/photos').filter((f) => f.endsWith('.jpg')).map((f) => `test/corpus/photos/${f}`),
    ];
    expect(files.length).toBeGreaterThan(10);
    const originals: Fingerprint[] = [];
    let weakestCopy = 1;
    for (const [n, file] of files.entries()) {
      const bytes = readFileSync(file);
      const photo = await decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      const original = print(photo.data, photo.width, photo.height, `photo ${n}`);
      originals.push(original);
      for (const k of [2, 4]) {
        const small = shrink(photo.data, photo.width, photo.height, k);
        const resaved = await decode(await encode(new ImageData(small.data, small.width, small.height), { quality: 50 }));
        for (const copy of [print(small.data, small.width, small.height), print(resaved.data, resaved.width, resaved.height)]) {
          expect(compare(original, copy), `${file} at 1/${k}`).toBe('same');
          weakestCopy = Math.min(weakestCopy, likeness(original.signature!, copy.signature!));
        }
      }
    }
    let closestOthers = -1;
    for (let i = 0; i < originals.length; i++)
      for (let j = i + 1; j < originals.length; j++) {
        expect(compare(originals[i]!, originals[j]!), `${files[i]} and ${files[j]}`).toBeNull();
        closestOthers = Math.max(closestOthers, likeness(originals[i]!.signature!, originals[j]!.signature!));
      }
    // Well clear of the thresholds on both sides (measured: copies ≥ 0.999, others ≤ 0.69).
    expect(weakestCopy).toBeGreaterThan(TOLERANCE.same.likeness + 0.01);
    expect(closestOthers).toBeLessThan(TOLERANCE.similar.likeness - 0.05);
  }, 60_000);
});
