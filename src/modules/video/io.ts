import {
  BlobSource,
  canEncodeAudio,
  canEncodeVideo,
  Input,
  MovOutputFormat,
  MP3,
  Mp3OutputFormat,
  MP4,
  Mp4OutputFormat,
  Output,
  QTFF,
  QUALITY_HIGH,
  StreamTarget,
  WAVE,
  WavOutputFormat,
  type AudioCodec,
  type OutputFormat,
  type StreamTargetChunk,
  type VideoCodec,
} from 'mediabunny';
import type { FileKind, OutputWriter, RunContext, StudioFile } from '../../core/types';
import { tm } from '../../i18n/messages';

/**
 * What the video and audio operations share: the containers they read and
 * write, an output that streams to `ctx.output`, and the choice of encoder
 * when something has to be re-encoded. Encoders are the browser's own
 * (WebCodecs): Unsent ships none.
 */

/** The containers written: one per file kind. */
export type Container = 'mp4' | 'mov' | 'm4a' | 'mp3' | 'wav';

const MIME: Record<Container, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
};

/** The container a file of this kind is written back as. */
export const containerFor = (kind: FileKind): Container => (kind === 'mov' || kind === 'm4a' || kind === 'mp3' || kind === 'wav' ? kind : 'mp4');

export const INPUT_FORMATS = [MP4, QTFF, MP3, WAVE];

export const openInput = (file: StudioFile) => new Input({ formats: INPUT_FORMATS, source: new BlobSource(file.blob) });

function format(container: Container): OutputFormat {
  switch (container) {
    // Fast start: room for the index is reserved at the start (sized from packet counts), so the
    // file plays while downloading and is still written front to back, never held in memory.
    case 'mov':
      return new MovOutputFormat({ fastStart: 'reserve' });
    case 'mp3':
      return new Mp3OutputFormat();
    case 'wav':
      return new WavOutputFormat();
    default:
      return new Mp4OutputFormat({ fastStart: 'reserve' });
  }
}

/**
 * A WritableStream for Mediabunny's StreamTarget that writes at the positions it asks for. For M4A,
 * the file type box says so ('M4A '), as Apple's apps write it, so that the file is known as audio.
 */
function positionalStream(writer: OutputWriter, container: Container): WritableStream<StreamTargetChunk> {
  return new WritableStream({
    write: ({ data, position }) => {
      if (container === 'm4a' && position === 0 && data.length >= 12 && String.fromCharCode(...data.subarray(4, 8)) === 'ftyp') {
        data = data.slice();
        data.set([0x4d, 0x34, 0x41, 0x20], 8); // 'M4A '
      }
      writer.writeAt(data, position);
    },
  });
}

export interface MediaOutput {
  output: Output;
  container: Container;
  /** Finish: the result, named `base` with the container's extension. */
  close(base: string): Promise<StudioFile>;
  /** Give up: nothing is kept. */
  abort(): Promise<void>;
}

export async function openOutput(ctx: RunContext, container: Container): Promise<MediaOutput> {
  const writer = ctx.output ? await ctx.output() : null;
  if (!writer) throw new Error('No output to write to');
  const output = new Output({
    format: format(container),
    target: new StreamTarget(positionalStream(writer, container), { chunked: true, chunkSize: 4 * 1024 * 1024 }),
  });
  return {
    output,
    container,
    close: async (base) => ({ name: `${base}.${container}`, kind: container, blob: await writer.close(MIME[container]) }),
    abort: async () => {
      await output.cancel().catch(() => undefined);
      await writer.abort();
    },
  };
}

/** A file name without the extension of any format these operations read or write. */
export const stripMediaExtension = (name: string) => name.replace(/\.(mp4|m4v|mov|qt|m4a|m4b|mp3|wav|wave|aac)$/i, '');

const CODEC_NAMES: Record<string, string> = {
  avc: 'H.264',
  hevc: 'HEVC (H.265)',
  vp9: 'VP9',
  av1: 'AV1',
  vp8: 'VP8',
  prores: 'ProRes',
  aac: 'AAC',
  opus: 'Opus',
  mp3: 'MP3',
  vorbis: 'Vorbis',
  flac: 'FLAC',
  ac3: 'AC-3',
  eac3: 'E-AC-3',
};
export const codecName = (c: string) => CODEC_NAMES[c] ?? (c.startsWith('pcm') ? 'PCM' : c.toUpperCase());

/** Video codecs tried for re-encoding, after the first clip's own: H.264 plays everywhere. */
const VIDEO_PREFERENCE: VideoCodec[] = ['avc', 'hevc', 'vp9', 'av1'];

/** The codec to re-encode video with: the original one if the browser can encode it, else the most widely playable one it can. */
export async function chooseVideoCodec(container: Container, original: string | null, width: number, height: number): Promise<VideoCodec> {
  const supported = format(container).getSupportedVideoCodecs();
  const order = [...new Set([original, ...VIDEO_PREFERENCE])].filter((c): c is VideoCodec => !!c && VIDEO_PREFERENCE.includes(c as VideoCodec) && supported.includes(c as VideoCodec));
  for (const codec of order) if (await canEncodeVideo(codec, { width, height, quality: QUALITY_HIGH })) return codec;
  throw new Error(tm('tools.code.video.noVideoEncoder', 'This browser can’t encode video, so clips that differ can’t be re-encoded. Try a recent version of Chrome, Edge, Firefox or Safari.'));
}

/**
 * The codec (and sample rate) to re-encode sound with. WAV takes 16-bit PCM, which needs no encoder.
 * Otherwise AAC, which plays everywhere (Chrome and Edge have an AAC encoder on Windows and Mac,
 * Safari everywhere), else Opus, which every browser can encode (at 48 kHz, the rate it works at).
 */
export async function chooseAudioCodec(container: Container, sampleRate: number, channels: number): Promise<{ codec: AudioCodec; sampleRate: number }> {
  if (container === 'wav') return { codec: 'pcm-s16', sampleRate };
  for (const [codec, rate] of [['aac', sampleRate], ['opus', 48000]] as const) {
    if (await canEncodeAudio(codec, { sampleRate: rate, numberOfChannels: channels, quality: QUALITY_HIGH })) return { codec, sampleRate: rate };
  }
  throw new Error(tm('tools.code.video.noAudioEncoder', 'This browser can’t encode sound, so files that differ can’t be re-encoded. Try a recent version of Chrome, Edge, Firefox or Safari.'));
}

/** Seconds as the user writes them back: "1:05.5", "0:07". */
export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds * 10) / 10);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = s - h * 3600 - m * 60;
  const sec = (rest < 10 ? '0' : '') + (Number.isInteger(rest) ? String(rest) : rest.toFixed(1));
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/**
 * A time typed by the user: seconds ("90", "12.5"), or minutes and seconds ("1:30", "1:30.25"),
 * or hours too ("1:02:03"). A comma works as the decimal mark. Null when it isn't a time.
 */
export function parseTime(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$|^\d+:[0-5]?\d(\.\d+)?$|^\d+:[0-5]?\d:[0-5]?\d(\.\d+)?$/.test(t)) return null;
  return t.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}
