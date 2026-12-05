import { tm } from '../../i18n/messages';
import { converterToSrgb, profileFromColr } from './colour';
import { hevcCodecString, planHeic, type HeicPlan, type Transform } from './heif';

/**
 * Decodes a HEIC photo with the browser's own HEVC video decoder (WebCodecs),
 * which uses the operating system's or the hardware's decoder: Chrome and
 * Edge on most Mac, Windows and Android devices, and Safari. Unsent ships no
 * HEVC decoder of its own for this.
 *
 * Each tile of the photo is one HEVC keyframe; the tiles are drawn into a
 * canvas at their grid positions, then the photo's crop, rotation and
 * mirroring are applied, as HEIF specifies.
 *
 * The browser APIs come in through `Env`, so the tests can run the same code
 * with a stand-in decoder and canvas.
 */

/** The parts of the 2D canvas API used here. */
export interface CanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): {
    drawImage(image: unknown, ...args: number[]): void;
    setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
    getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
    putImageData(data: { data: Uint8ClampedArray }, x: number, y: number): void;
  } | null;
}

interface FrameLike {
  timestamp: number;
  /** The colour space the HEVC stream itself declares (VUI), when it does. */
  colorSpace?: { primaries?: string | null } | null;
  close(): void;
}

export interface Env {
  VideoDecoder: {
    new (init: { output: (frame: FrameLike) => void; error: (e: Error) => void }): {
      configure(config: object): void;
      decode(chunk: unknown): void;
      flush(): Promise<void>;
      close(): void;
      readonly state: string;
    };
    isConfigSupported(config: object): Promise<{ supported?: boolean }>;
  };
  EncodedVideoChunk: new (init: { type: 'key'; timestamp: number; data: Uint8Array }) => unknown;
  createCanvas(width: number, height: number): CanvasLike;
}

/** The browser's WebCodecs and OffscreenCanvas, when it has them. */
export function browserEnv(): Env | null {
  const g = globalThis as unknown as Partial<Env> & { OffscreenCanvas?: new (w: number, h: number) => CanvasLike };
  if (!g.VideoDecoder || !g.EncodedVideoChunk || !g.OffscreenCanvas) return null;
  const Canvas = g.OffscreenCanvas;
  return { VideoDecoder: g.VideoDecoder, EncodedVideoChunk: g.EncodedVideoChunk, createCanvas: (w, h) => new Canvas(w, h) };
}

/** The decoder configuration for a photo's tiles. */
export function decoderConfig(plan: HeicPlan) {
  return { codec: hevcCodecString(plan.hvcC), description: plan.hvcC, codedWidth: plan.tileWidth, codedHeight: plan.tileHeight };
}

/** Whether this browser can decode HEVC as HEIC photos use it (Main profile; the common case). */
export async function canDecodeHevc(env: Env | null = browserEnv()): Promise<boolean> {
  if (!env) return false;
  try {
    return (await env.VideoDecoder.isConfigSupported({ codec: 'hvc1.1.6.L93.B0', codedWidth: 512, codedHeight: 512 })).supported === true;
  } catch {
    return false;
  }
}

/**
 * Decode the photo's primary image into a canvas, upright. Returns null when
 * the browser has no decoder for this photo's HEVC configuration. Throws
 * (HeifError) when the file itself can't be read.
 */
export async function decodeHeicWithWebCodecs(bytes: Uint8Array, env: Env | null = browserEnv()): Promise<CanvasLike | null> {
  if (!env) return null;
  const plan = planHeic(bytes);
  const config = decoderConfig(plan);
  let supported = false;
  try {
    supported = (await env.VideoDecoder.isConfigSupported(config)).supported === true;
  } catch {
    supported = false;
  }
  if (!supported) return null;

  const canvas = env.createCanvas(plan.width, plan.height);
  const ctx = context(canvas);
  let drawn = 0;
  let failure: Error | null = null;
  let streamPrimaries: string | null | undefined;
  const decoder = new env.VideoDecoder({
    // Frames are matched to tiles by timestamp (the tile's index), so output order doesn't matter.
    output: (frame) => {
      const tile = plan.tiles[frame.timestamp];
      streamPrimaries ??= frame.colorSpace?.primaries ?? null;
      try {
        if (tile) {
          ctx.drawImage(frame, tile.x, tile.y);
          drawn++;
        }
      } finally {
        frame.close();
      }
    },
    error: (e) => {
      failure = e;
    },
  });
  try {
    decoder.configure(config);
    plan.tiles.forEach((tile, i) => decoder.decode(new env.EncodedVideoChunk({ type: 'key', timestamp: i, data: tile.data })));
    await decoder.flush();
  } catch (e) {
    failure ??= e instanceof Error ? e : new Error(String(e));
  } finally {
    if (decoder.state !== 'closed') decoder.close();
  }
  if (failure) throw new Error(tm('tools.code.webcodecsHeic.decoderFailed', 'the browser’s HEVC decoder failed: {{problem}}', { problem: (failure as Error).message }));
  if (drawn !== plan.tiles.length) throw new Error(tm('tools.code.webcodecsHeic.decoderReturned', 'the browser’s HEVC decoder returned {{drawn}} of {{tiles}} tiles', { drawn, tiles: plan.tiles.length }));

  const upright = plan.transforms.reduce((src, t) => transform(src, t, env), canvas);
  // The container's colour profile is the photo's ('colr' overrides the stream). When the stream itself
  // declared wide-gamut primaries, the browser converted them while drawing, so there is nothing to do.
  if (!streamPrimaries || streamPrimaries === 'bt709') toSrgb(upright, plan.colour);
  return upright;
}

/** Convert a decoded image's pixels from the photo's colour profile to sRGB, in place. */
export function toSrgb(canvas: CanvasLike, colour: HeicPlan['colour']): void {
  const profile = profileFromColr(colour);
  const convert = profile && converterToSrgb(profile);
  if (!convert) return;
  const ctx = context(canvas);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  convert(image.data);
  ctx.putImageData(image, 0, 0);
}

function context(canvas: CanvasLike) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(tm('tools.code.webcodecsHeic.couldCreateD', 'Could not create a 2D canvas context'));
  return ctx;
}

/**
 * One HEIF transformation, into a new canvas. Matrices map source pixel
 * coordinates (y down) to destination ones: x' = a·x + c·y + e, y' = b·x + d·y + f.
 */
export function transform(src: CanvasLike, t: Transform, env: Pick<Env, 'createCanvas'>): CanvasLike {
  const W = src.width;
  const H = src.height;
  if (t.type === 'clap') {
    // Clean aperture: a crop centred on the image centre plus an offset.
    const w = Math.round(t.width);
    const h = Math.round(t.height);
    const left = Math.round(t.horizOff + (W - 1) / 2 - (w - 1) / 2);
    const top = Math.round(t.vertOff + (H - 1) / 2 - (h - 1) / 2);
    const out = env.createCanvas(w, h);
    context(out).drawImage(src, left, top, w, h, 0, 0, w, h);
    return out;
  }
  if (t.type === 'irot') {
    const k = t.quarterTurns & 3;
    if (k === 0) return src;
    // Anti-clockwise quarter turns.
    const out = env.createCanvas(k === 2 ? W : H, k === 2 ? H : W);
    const ctx = context(out);
    if (k === 1) ctx.setTransform(0, -1, 1, 0, 0, W);
    else if (k === 2) ctx.setTransform(-1, 0, 0, -1, W, H);
    else ctx.setTransform(0, 1, -1, 0, H, 0);
    ctx.drawImage(src, 0, 0);
    return out;
  }
  // imir: axis 0 flips top to bottom, axis 1 left to right. The standard's wording has been read
  // both ways; this follows libheif, the reference implementation (checked in heif.test.ts).
  const out = env.createCanvas(W, H);
  const ctx = context(out);
  if (t.axis === 0) ctx.setTransform(1, 0, 0, -1, 0, H);
  else ctx.setTransform(-1, 0, 0, 1, W, 0);
  ctx.drawImage(src, 0, 0);
  return out;
}
