import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { annexB, hevcCodecString, parseHeif, planHeic } from './heif';
import { decodeHeic } from './heic';
import { converterToSrgb, profileFromColr } from './colour';
import { decodeHeicWithWebCodecs, type CanvasLike, type Env } from './webcodecsHeic';

/** Synthetic iPhone-style photos made by scripts/make-heic-fixtures.py. */
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const FIXTURES = ['photo.heic', 'rotated.heic', 'grid.heic', 'grid-transformed.heic'];
// (display-p3.heic and p3-nclx.heic are wide-colour: tested below, against LittleCMS.)

describe('HEIF container', () => {
  it('reads a single-picture photo: one tile, cropped by its clean aperture', () => {
    const plan = planHeic(fixture('photo.heic'));
    expect(plan.tiles).toHaveLength(1);
    expect(plan.tiles[0]).toMatchObject({ x: 0, y: 0 });
    // HEVC codes 64×64; 'clap' crops to the 64×48 picture.
    expect([plan.tileWidth, plan.tileHeight, plan.width, plan.height]).toEqual([64, 64, 64, 64]);
    expect(plan.transforms).toEqual([{ type: 'clap', width: 64, height: 48, horizOff: 0, vertOff: -8 }]);
  });

  it('reads the rotation of a photo taken upright', () => {
    expect(planHeic(fixture('rotated.heic')).transforms.map((t) => t.type)).toContain('irot');
  });

  it('reads a grid of tiles, as iPhones store photos', () => {
    const plan = planHeic(fixture('grid.heic'));
    expect([plan.width, plan.height, plan.tileWidth, plan.tileHeight]).toEqual([128, 96, 64, 64]);
    expect(plan.tiles.map((t) => [t.x, t.y])).toEqual([
      [0, 0],
      [64, 0],
      [0, 64],
      [64, 64],
    ]);
    expect(plan.transforms).toEqual([{ type: 'irot', quarterTurns: 3 }]);
    const file = parseHeif(fixture('grid.heic'));
    expect(file.items.get(file.primary)?.type).toBe('grid');
    expect([...file.items.values()].filter((i) => i.type === 'hvc1').every((i) => i.hidden)).toBe(true);
  });

  it('keeps transformations in the order they are listed', () => {
    expect(planHeic(fixture('grid-transformed.heic')).transforms.map((t) => t.type)).toEqual(['clap', 'irot', 'imir']);
  });

  it('rejects files it cannot use, with a reason', () => {
    expect(() => planHeic(new Uint8Array(64))).toThrow(/no HEIF "meta" box/);
    const cut = fixture('grid.heic').slice(0, 900);
    expect(() => planHeic(cut)).toThrow(/cut short|damaged|missing/);
  });
});

describe('HEVC codec string', () => {
  /** An hvcC header with the given profile, compatibility flags, constraint bytes and level. */
  const hvcC = (b1: number, compat: number, constraints: number[], level: number) => {
    const out = new Uint8Array(23);
    out[0] = 1;
    out[1] = b1;
    new DataView(out.buffer).setUint32(2, compat);
    out.set(constraints, 6);
    out[12] = level;
    return out;
  };

  it.each([
    // Main profile, level 3.1, progressive source flag: the example in ISO/IEC 14496-15 Annex E.
    [hvcC(0x01, 0x60000000, [0xb0, 0, 0, 0, 0, 0], 93), 'hvc1.1.6.L93.B0'],
    // Main 10, high tier, level 5.1.
    [hvcC(0x22, 0x20000000, [0x90, 0, 0, 0, 0, 0], 153), 'hvc1.2.4.H153.90'],
    // Main Still Picture with constraint bytes further in.
    [hvcC(0x03, 0x10000000, [0x80, 0, 0, 0x01, 0, 0], 120), 'hvc1.3.8.L120.80.0.0.1'],
  ])('%#: %s', (config, expected) => {
    expect(hevcCodecString(config)).toBe(expected);
  });

  it('reads real configurations', () => {
    for (const name of FIXTURES) expect(hevcCodecString(planHeic(fixture(name)).hvcC), name).toMatch(/^hvc1\.[A-C]?\d+\.[0-9A-F]+\.[LH]\d+(\.[0-9A-F]+)*$/);
  });
});

// ---------------------------------------------------------------------------
// The WebCodecs path, checked against libheif. ffmpeg stands in for the
// browser's HEVC decoder, decoding exactly the bytes the browser would get
// (the same tile data and configuration); a small software canvas stands in
// for OffscreenCanvas. The result must match libheif's decoding of the file.
// ---------------------------------------------------------------------------

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

// CI sets REQUIRE_FFMPEG, so these checks can't be skipped there unnoticed.
it.runIf(process.env.REQUIRE_FFMPEG === '1')('has ffmpeg for the WebCodecs checks', () => {
  expect(hasFfmpeg, 'ffmpeg is not installed').toBe(true);
});

interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** A canvas in software: integer positions, transforms of quarter turns and mirrors, as used here. */
class SoftCanvas implements CanvasLike, Pixels {
  data: Uint8ClampedArray;
  private m = [1, 0, 0, 1, 0, 0];
  constructor(
    public width: number,
    public height: number,
  ) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }
  getContext() {
    return {
      getImageData: (x: number, y: number, w: number, h: number) => {
        expect([x, y, w, h]).toEqual([0, 0, this.width, this.height]);
        return { data: this.data.slice() };
      },
      putImageData: (image: { data: Uint8ClampedArray }) => void this.data.set(image.data),
      setTransform: (...m: number[]) => void (this.m = m),
      drawImage: (img: unknown, ...a: number[]) => {
        const src = img as Pixels;
        const [sx, sy, sw, sh, dx, dy] = a.length === 2 ? [0, 0, src.width, src.height, a[0]!, a[1]!] : (a as [number, number, number, number, number, number]);
        const [ma, mb, mc, md, me, mf] = this.m as [number, number, number, number, number, number];
        for (let j = 0; j < sh; j++) {
          for (let i = 0; i < sw; i++) {
            const x = sx + i;
            const y = sy + j;
            if (x < 0 || y < 0 || x >= src.width || y >= src.height) continue;
            // Map the pixel's centre.
            const cx = dx + i + 0.5;
            const cy = dy + j + 0.5;
            const X = Math.floor(ma * cx + mc * cy + me);
            const Y = Math.floor(mb * cx + md * cy + mf);
            if (X < 0 || Y < 0 || X >= this.width || Y >= this.height) continue;
            this.data.set(src.data.subarray((y * src.width + x) * 4, (y * src.width + x) * 4 + 4), (Y * this.width + X) * 4);
          }
        }
      },
    };
  }
}

/** Decode one tile with ffmpeg, as the browser's decoder would. */
function ffmpegDecode(hvcC: Uint8Array, data: Uint8Array, width: number, height: number): Pixels {
  const run = spawnSync('ffmpeg', ['-v', 'error', '-f', 'hevc', '-i', 'pipe:0', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], {
    input: annexB(hvcC, data),
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.status !== 0) throw new Error(run.stderr.toString());
  expect(run.stdout.length).toBe(width * height * 4);
  return { width, height, data: new Uint8ClampedArray(run.stdout) };
}

/** WebCodecs as the browser has it, with ffmpeg doing the decoding. Frames come out in reverse order, as a decoder may. */
function ffmpegEnv(calls: { configs: object[]; chunks: number }, streamPrimaries: string | null = null): Env {
  class Decoder {
    state = 'unconfigured';
    private config: { description: Uint8Array; codedWidth: number; codedHeight: number } | null = null;
    private queue: { timestamp: number; data: Uint8Array }[] = [];
    constructor(private readonly init: { output: (f: never) => void; error: (e: Error) => void }) {}
    static async isConfigSupported(config: { codec: string }) {
      return { supported: /^hvc1\./.test(config.codec) };
    }
    configure(config: { description: Uint8Array; codedWidth: number; codedHeight: number }) {
      calls.configs.push(config);
      this.config = config;
      this.state = 'configured';
    }
    decode(chunk: { type: string; timestamp: number; data: Uint8Array }) {
      expect(chunk.type).toBe('key');
      calls.chunks++;
      this.queue.push(chunk);
    }
    async flush() {
      for (const chunk of [...this.queue].reverse()) {
        const c = this.config!;
        const frame = {
          ...ffmpegDecode(c.description, chunk.data, c.codedWidth, c.codedHeight),
          timestamp: chunk.timestamp,
          colorSpace: { primaries: streamPrimaries },
          close() {},
        };
        this.init.output(frame as never);
      }
      this.queue = [];
    }
    close() {
      this.state = 'closed';
    }
  }
  return {
    VideoDecoder: Decoder as unknown as Env['VideoDecoder'],
    EncodedVideoChunk: class {
      constructor(init: object) {
        Object.assign(this, init);
      }
    } as unknown as Env['EncodedVideoChunk'],
    createCanvas: (w, h) => new SoftCanvas(w, h),
  };
}

/** Mean absolute difference per channel. The two decoders convert YUV to RGB with slightly different rounding. */
function difference(a: Pixels, b: Pixels): number {
  let sum = 0;
  for (let i = 0; i < a.data.length; i++) if (i % 4 !== 3) sum += Math.abs(a.data[i]! - b.data[i]!);
  return sum / ((a.data.length / 4) * 3);
}

describe.skipIf(!hasFfmpeg)('HEIC through WebCodecs (ffmpeg standing in for the browser decoder)', () => {
  it.each(FIXTURES)('%s matches libheif', async (name) => {
    const bytes = fixture(name);
    const calls = { configs: [] as object[], chunks: 0 };
    const result = (await decodeHeicWithWebCodecs(bytes, ffmpegEnv(calls))) as SoftCanvas;
    const reference = await decodeHeic(bytes, name);
    expect([result.width, result.height], 'size').toEqual([reference.width, reference.height]);
    expect(difference(result, reference)).toBeLessThan(3);
    const plan = planHeic(bytes);
    expect(calls.chunks).toBe(plan.tiles.length);
    expect(calls.configs).toEqual([expect.objectContaining({ codec: hevcCodecString(plan.hvcC), codedWidth: 64, codedHeight: 64 })]);
  });

  it('places the top-left marker where libheif does after crop, rotation and mirroring', async () => {
    const bytes = fixture('grid-transformed.heic');
    const ours = (await decodeHeicWithWebCodecs(bytes, ffmpegEnv({ configs: [], chunks: 0 }))) as SoftCanvas;
    const white = (p: Pixels) => {
      const at: number[] = [];
      for (let i = 0; i < p.width * p.height; i++) if (p.data[i * 4]! > 235 && p.data[i * 4 + 1]! > 235 && p.data[i * 4 + 2]! > 235) at.push(i);
      return at;
    };
    const reference = await decodeHeic(bytes, 'grid-transformed.heic');
    const a = white(ours);
    const b = new Set(white(reference));
    expect(a.length).toBeGreaterThan(100);
    expect(a.filter((i) => b.has(i)).length / a.length).toBeGreaterThan(0.95);
  });
});

describe('when the browser has no HEVC decoder', () => {
  it('reports that, so the next decoder can be tried', async () => {
    const env = ffmpegEnv({ configs: [], chunks: 0 });
    env.VideoDecoder.isConfigSupported = async () => ({ supported: false });
    expect(await decodeHeicWithWebCodecs(fixture('photo.heic'), env)).toBeNull();
    expect(await decodeHeicWithWebCodecs(fixture('photo.heic'), null)).toBeNull();
  });
});

describe.skipIf(!hasFfmpeg)('wide-colour HEIC photos (Display P3), through WebCodecs', () => {
  const SAMPLES = (JSON.parse(readFileSync(new URL('./fixtures/display-p3.samples.json', import.meta.url), 'utf8')) as { samples: { p3: number[]; srgb: number[] }[] }).samples;
  /** The photo's patches (scripts/make-heic-fixtures.py) and their centres. */
  const PATCHES = [
    [180, 120, 60],
    [60, 160, 90],
    [90, 90, 200],
    [200, 60, 120],
  ].map((p3, i) => ({ p3, srgb: SAMPLES.find((s) => s.p3.join() === p3.join())!.srgb, x: (i % 2) * 32 + 16, y: Math.floor(i / 2) * 24 + 12 }));
  const at = (p: Pixels, x: number, y: number) => [...p.data.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 3)];
  const off = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));

  it.each(['display-p3.heic', 'p3-nclx.heic'])('%s comes out in sRGB, as LittleCMS converts it', async (name) => {
    const bytes = fixture(name);
    const ours = (await decodeHeicWithWebCodecs(bytes, ffmpegEnv({ configs: [], chunks: 0 }))) as unknown as SoftCanvas;
    const raw = await decodeHeic(bytes, name);
    for (const p of PATCHES) {
      // HEVC is lossy, and the decoders round YUV to RGB slightly differently: within a few levels.
      expect(off(at(ours, p.x, p.y), p.srgb), `${name} patch ${p.p3}`).toBeLessThanOrEqual(5);
    }
    // Unconverted, the colours are visibly off: this is what the conversion fixes.
    expect(Math.max(...PATCHES.map((p) => off(at(raw, p.x, p.y), p.srgb)))).toBeGreaterThan(12);
  });

  it('libheif’s pixels get the same conversion (HEIC_DECODER=libheif builds)', async () => {
    const bytes = fixture('display-p3.heic');
    const raw = await decodeHeic(bytes, 'display-p3.heic');
    converterToSrgb(profileFromColr(planHeic(bytes).colour)!)!(raw.data);
    for (const p of PATCHES) expect(off(at(raw, p.x, p.y), p.srgb)).toBeLessThanOrEqual(5);
  });

  it('does not convert twice when the HEVC stream itself declares Display P3 (the browser converts it then)', async () => {
    const bytes = fixture('display-p3.heic');
    const ours = (await decodeHeicWithWebCodecs(bytes, ffmpegEnv({ configs: [], chunks: 0 }, 'smpte432'))) as unknown as SoftCanvas;
    const raw = await decodeHeic(bytes, 'display-p3.heic');
    // The stand-in decoder doesn't convert, so the pixels stay as decoded.
    expect(difference(ours, raw)).toBeLessThan(3);
  });
});

