import {
  BlobSource,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MovOutputFormat,
  Mp4OutputFormat,
  MP4,
  Output,
  QTFF,
  StreamTarget,
  type EncodedPacket,
  type InputAudioTrack,
  type InputVideoTrack,
  type StreamTargetChunk,
} from 'mediabunny';
import { throwIfAborted } from '../../core/executor';
import type { OutputWriter, ParamValues, RunContext, StudioFile } from '../../core/types';
import { tm } from '../../i18n/messages';

/**
 * Merge videos without re-encoding: the compressed video and sound of each
 * clip are copied, in order, into one MP4 or MOV, each clip starting where
 * the one before it ends. Nothing is decoded, so no frame changes and it
 * works in every browser; it is about as fast as reading the files.
 *
 * That needs clips recorded with the same settings (the usual case for clips
 * from one phone, camera or app): one video and sound format, frame size,
 * rotation and encoder configuration, since an MP4 track has one decoder
 * configuration. Clips that differ are refused with the difference named.
 *
 * Joins: AAC sound starts with a "priming" frame that the file's edit list
 * hides (about 21 ms). After the first clip it would overlap the end of the
 * clip before, so it is dropped: picture and sound stay in sync, and at most
 * a faint click can be heard where the next clip's sound begins.
 *
 * Output streams to `ctx.output` (on-device storage in large batches), with
 * room for the index reserved at the start ("fast start"), so the result
 * plays while it downloads and long videos never have to fit in memory.
 */

interface Clip {
  file: StudioFile;
  input: Input;
  video: InputVideoTrack;
  audio: InputAudioTrack | null;
  /** Presentation time of the first frame: the clip's start. */
  start: number;
  /** Presentation time where its last frame ends. */
  end: number;
  videoPackets: number;
  audioPackets: number;
  extraTracks: number;
}

/** What has to match between clips, in words for the message when it doesn't. */
interface Settings {
  videoCodec: string;
  width: number;
  height: number;
  rotation: number;
  flip: boolean;
  videoConfig: Uint8Array;
  audio: null | { codec: string; sampleRate: number; channels: number; config: Uint8Array };
}

const bytes = (d: AllowSharedBufferSource | undefined): Uint8Array =>
  d === undefined ? new Uint8Array(0) : d instanceof Uint8Array ? d : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d);
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

const CODEC_NAMES: Record<string, string> = { avc: 'H.264', hevc: 'HEVC (H.265)', vp9: 'VP9', av1: 'AV1', vp8: 'VP8', aac: 'AAC', opus: 'Opus', mp3: 'MP3', flac: 'FLAC', ac3: 'AC-3', eac3: 'E-AC-3' };
const codecName = (c: string) => CODEC_NAMES[c] ?? c.toUpperCase();

async function open(file: StudioFile): Promise<Clip> {
  const input = new Input({ formats: [MP4, QTFF], source: new BlobSource(file.blob) });
  let video: InputVideoTrack | null;
  try {
    video = await input.getPrimaryVideoTrack();
  } catch {
    throw new Error(tm('tools.code.video.unreadable', '"{{name}}" could not be read as an MP4 or MOV video', { name: file.name }));
  }
  if (!video) throw new Error(tm('tools.code.video.noVideo', '"{{name}}" has no video track', { name: file.name }));
  if (!(await video.getCodec())) throw new Error(tm('tools.code.video.unknownCodec', '"{{name}}" uses a video format that can’t be read here', { name: file.name }));
  const audio = await input.getPrimaryAudioTrack();
  if (audio && !(await audio.getCodec())) throw new Error(tm('tools.code.video.unknownAudio', '"{{name}}" uses a sound format that can’t be read here', { name: file.name }));

  // Timing from packet metadata only (no media data read): the clip's span, and packet counts for the index.
  let start = Infinity;
  let end = -Infinity;
  let videoPackets = 0;
  for await (const p of new EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) {
    start = Math.min(start, p.timestamp);
    end = Math.max(end, p.timestamp + p.duration);
    videoPackets++;
  }
  if (videoPackets === 0) throw new Error(tm('tools.code.video.empty', '"{{name}}" has no video frames', { name: file.name }));
  let audioPackets = 0;
  if (audio) for await (const _ of new EncodedPacketSink(audio).packets(undefined, undefined, { metadataOnly: true })) audioPackets++;
  const extraTracks = (await input.getTracks()).length - 1 - (audio ? 1 : 0);
  return { file, input, video, audio, start, end, videoPackets, audioPackets, extraTracks };
}

async function settings(clip: Clip): Promise<Settings> {
  const { video, audio } = clip;
  const vc = await video.getDecoderConfig();
  const ac = audio ? await audio.getDecoderConfig() : null;
  return {
    videoCodec: (await video.getCodec())!,
    width: await video.getCodedWidth(),
    height: await video.getCodedHeight(),
    rotation: await video.getRotation(),
    flip: await video.getFlip(),
    videoConfig: bytes(vc?.description),
    audio: audio
      ? { codec: (await audio.getCodec())!, sampleRate: await audio.getSampleRate(), channels: await audio.getNumberOfChannels(), config: bytes(ac?.description) }
      : null,
  };
}

/** Why `s` can't be joined to `first`, in words, or null when it can. */
function difference(name: string, first: string, f: Settings, s: Settings): string | null {
  const p = { name, first };
  if (s.videoCodec !== f.videoCodec) return tm('tools.code.video.diffCodec', '“{{name}}” is {{codec}} video and “{{first}}” is {{firstCodec}}', { ...p, codec: codecName(s.videoCodec), firstCodec: codecName(f.videoCodec) });
  if (s.width !== f.width || s.height !== f.height) return tm('tools.code.video.diffSize', '“{{name}}” is {{size}} and “{{first}}” is {{firstSize}}', { ...p, size: `${s.width}×${s.height}`, firstSize: `${f.width}×${f.height}` });
  if (s.rotation !== f.rotation || s.flip !== f.flip) return tm('tools.code.video.diffRotation', '“{{name}}” is turned a different way than “{{first}}” (one was recorded upright, the other sideways)', p);
  if (!sameBytes(s.videoConfig, f.videoConfig)) return tm('tools.code.video.diffSettings', '“{{name}}” was recorded with different video settings than “{{first}}” (such as another frame rate or quality)', p);
  if (!s.audio !== !f.audio) return s.audio ? tm('tools.code.video.diffHasSound', '“{{name}}” has sound and “{{first}}” has none', p) : tm('tools.code.video.diffNoSound', '“{{name}}” has no sound and “{{first}}” has', p);
  if (s.audio && f.audio) {
    const a = s.audio;
    const b = f.audio;
    if (a.codec !== b.codec || a.sampleRate !== b.sampleRate || a.channels !== b.channels || !sameBytes(a.config, b.config)) {
      const layout = (n: number) =>
        n === 1 ? tm('tools.code.video.mono', 'mono') : n === 2 ? tm('tools.code.video.stereo', 'stereo') : tm('tools.code.video.channels', '{{count}} channels', { count: n });
      const describe = (x: NonNullable<Settings['audio']>) => `${codecName(x.codec)}, ${x.sampleRate / 1000} kHz, ${layout(x.channels)}`;
      return tm('tools.code.video.diffSound', '“{{name}}” has different sound ({{sound}}) than “{{first}}” ({{firstSound}})', { ...p, sound: describe(a), firstSound: describe(b) });
    }
  }
  return null;
}

/** A WritableStream for Mediabunny's StreamTarget that writes at the positions it asks for. */
function positionalStream(writer: OutputWriter): WritableStream<StreamTargetChunk> {
  return new WritableStream({ write: (chunk) => writer.writeAt(chunk.data, chunk.position) });
}

export async function merge(files: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const clips: Clip[] = [];
  try {
    for (const file of files) {
      throwIfAborted(ctx.signal);
      clips.push(await open(file));
    }
    const first = clips[0]!;
    const base = await settings(first);
    for (const clip of clips.slice(1)) {
      const why = difference(clip.file.name, first.file.name, base, await settings(clip));
      if (why) {
        throw new Error(
          tm('tools.code.video.cannotJoin', 'These videos can’t be joined without re-encoding: {{why}}. Unsent joins clips recorded with the same settings, usually from the same phone, camera or app, without changing a single frame.', { why }),
        );
      }
    }
    if (clips.some((c) => c.extraTracks > 0)) {
      ctx.warn(tm('tools.code.video.extraTracks', 'Only the main video and sound tracks were kept. Other tracks (such as subtitles, timecode or a second sound track) were left out.'));
    }
    return [await write(clips, base, params, ctx)];
  } finally {
    for (const c of clips) c.input.dispose();
  }
}

async function write(clips: Clip[], base: Settings, params: ParamValues, ctx: RunContext): Promise<StudioFile> {
  const first = clips[0]!;
  const mov = first.file.kind === 'mov';
  const writer = ctx.output ? await ctx.output() : null;
  if (!writer) throw new Error('No output to write to');
  const output = new Output({
    // Fast start: room for the index is reserved at the start, from the exact packet counts.
    format: mov ? new MovOutputFormat({ fastStart: 'reserve' }) : new Mp4OutputFormat({ fastStart: 'reserve' }),
    target: new StreamTarget(positionalStream(writer), { chunked: true, chunkSize: 4 * 1024 * 1024 }),
  });
  const videoOut = new EncodedVideoPacketSource(base.videoCodec as ConstructorParameters<typeof EncodedVideoPacketSource>[0]);
  const audioOut = base.audio ? new EncodedAudioPacketSource(base.audio.codec as ConstructorParameters<typeof EncodedAudioPacketSource>[0]) : null;
  output.addVideoTrack(videoOut, {
    rotation: base.rotation as 0 | 90 | 180 | 270,
    flip: base.flip,
    maximumPacketCount: clips.reduce((n, c) => n + c.videoPackets, 0),
  });
  if (audioOut) output.addAudioTrack(audioOut, { maximumPacketCount: clips.reduce((n, c) => n + c.audioPackets, 0) });

  const videoConfig = (await first.video.getDecoderConfig())!;
  const audioConfig = first.audio ? ((await first.audio.getDecoderConfig()) ?? undefined) : undefined;
  const total = clips.reduce((n, c) => n + c.videoPackets + c.audioPackets, 0);
  let done = 0;
  let offset = 0;
  let audioEnd = -Infinity;
  let videoStarted = false;
  let audioStarted = false;

  try {
    await output.start();
    for (const [i, clip] of clips.entries()) {
      const shift = offset - clip.start;
      const videoPackets = new EncodedPacketSink(clip.video).packets();
      const audioPackets = clip.audio ? new EncodedPacketSink(clip.audio).packets() : null;
      let v: EncodedPacket | undefined = (await videoPackets.next()).value ?? undefined;
      let a: EncodedPacket | undefined = audioPackets ? ((await audioPackets.next()).value ?? undefined) : undefined;
      // Interleave by time, so the muxer never holds one track waiting for the other.
      while (v || a) {
        throwIfAborted(ctx.signal);
        if (v && (!a || v.timestamp <= a.timestamp)) {
          await videoOut.add(v.clone({ timestamp: v.timestamp + shift }), videoStarted ? undefined : { decoderConfig: videoConfig });
          videoStarted = true;
          v = (await videoPackets.next()).value ?? undefined;
        } else if (a) {
          const at = a.timestamp + shift;
          // After the first clip, a frame that would start before the previous one ends is the hidden priming frame.
          if (i === 0 || at >= audioEnd - 1e-6) {
            await audioOut!.add(a.clone({ timestamp: at }), audioStarted ? undefined : { decoderConfig: audioConfig! });
            audioStarted = true;
            audioEnd = at + a.duration;
          }
          a = audioPackets ? ((await audioPackets.next()).value ?? undefined) : undefined;
        }
        done++;
        if (done % 64 === 0) ctx.progress(done / total);
      }
      offset += clip.end - clip.start;
    }
    await output.finalize();
  } catch (err) {
    await output.cancel().catch(() => undefined);
    await writer.abort();
    throw err;
  }
  ctx.progress(1);
  const ext = mov ? 'mov' : 'mp4';
  const name = String(params.fileName ?? '').trim().replace(/\.(mp4|mov|m4v)$/i, '') || 'merged';
  return { name: `${name}.${ext}`, kind: mov ? 'mov' : 'mp4', blob: await writer.close(mov ? 'video/quicktime' : 'video/mp4') };
}
