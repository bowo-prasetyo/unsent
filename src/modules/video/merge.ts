import {
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  QUALITY_HIGH,
  VideoSample,
  VideoSampleSink,
  VideoSampleSource,
  type AudioCodec,
  type Input,
  type InputAudioTrack,
  type InputVideoTrack,
  type VideoCodec,
} from 'mediabunny';
import { throwIfAborted } from '../../core/executor';
import type { ParamValues, RunContext, StudioFile } from '../../core/types';
import { tm } from '../../i18n/messages';
import { AudioConverter } from './resample';
import { chooseAudioCodec, chooseVideoCodec, codecName, containerFor, openInput, openOutput, stripMediaExtension, type Container } from './io';

/**
 * Merge videos (or sound files): the clips are joined in order, each starting
 * where the one before it ends, into one file in the first clip's format.
 *
 * Copied where possible. An MP4 track has one decoder configuration, so the
 * picture can be copied, packet for packet, only when every clip has the same
 * video format, frame size, rotation and encoder configuration (the usual
 * case for clips from one phone, camera or app); the sound likewise. Copying
 * decodes nothing: no quality is lost and it is about as fast as reading.
 *
 * Re-encoded where not (unless the user asked to stop instead): only the
 * track that differs. Picture: decoded and re-encoded at the first clip's
 * size, as it is shown (rotation applied); other shapes fit inside it with
 * black bars. Sound: resampled to the first clip's rate and channels; clips
 * without sound get silence. The browser decodes and encodes (WebCodecs).
 *
 * Joins: AAC sound starts with a "priming" frame that the file's edit list
 * hides (about 21 ms). After the first clip it would overlap the end of the
 * clip before, so it is dropped when copying, and cut off when re-encoding.
 *
 * Output streams to `ctx.output` (on-device storage in large batches), with
 * room for the index reserved at the start ("fast start").
 */

interface Clip {
  file: StudioFile;
  input: Input;
  video: InputVideoTrack | null;
  audio: InputAudioTrack | null;
  /** Presentation time where the clip starts: its first frame, or for sound files its first sound. */
  start: number;
  /** Presentation time where it ends. */
  end: number;
  videoPackets: number;
  audioPackets: number;
  extraTracks: number;
}

interface VideoSettings {
  codec: string;
  width: number;
  height: number;
  rotation: number;
  flip: boolean;
  config: Uint8Array;
}
interface AudioSettings {
  codec: string;
  sampleRate: number;
  channels: number;
  config: Uint8Array;
}

type Mode = 'reencode' | 'stop';
type Plan = 'none' | 'copy' | 'encode';

const bytes = (d: AllowSharedBufferSource | undefined): Uint8Array =>
  d === undefined ? new Uint8Array(0) : d instanceof Uint8Array ? d : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d);
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

async function open(file: StudioFile, sound: boolean): Promise<Clip> {
  const input = openInput(file);
  try {
    let video: InputVideoTrack | null;
    let audio: InputAudioTrack | null;
    try {
      video = sound ? null : await input.getPrimaryVideoTrack();
      audio = await input.getPrimaryAudioTrack();
    } catch {
      throw new Error(
        sound
          ? tm('tools.code.video.unreadableAudio', '"{{name}}" could not be read as an M4A, MP3 or WAV file', { name: file.name })
          : tm('tools.code.video.unreadable', '"{{name}}" could not be read as an MP4 or MOV video', { name: file.name }),
      );
    }
    if (!sound && !video) throw new Error(tm('tools.code.video.noVideo', '"{{name}}" has no video track', { name: file.name }));
    if (sound && !audio) throw new Error(tm('tools.code.video.noAudio', '"{{name}}" has no sound', { name: file.name }));
    if (video && !(await video.getCodec())) throw new Error(tm('tools.code.video.unknownCodec', '"{{name}}" uses a video format that can’t be read here', { name: file.name }));
    if (audio && !(await audio.getCodec())) throw new Error(tm('tools.code.video.unknownAudio', '"{{name}}" uses a sound format that can’t be read here', { name: file.name }));

    // Timing from packet metadata only (no media data read): the clip's span, and packet counts for the index.
    let start = Infinity;
    let end = -Infinity;
    let videoPackets = 0;
    let audioPackets = 0;
    if (video) {
      for await (const p of new EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) {
        start = Math.min(start, p.timestamp);
        end = Math.max(end, p.timestamp + p.duration);
        videoPackets++;
      }
      if (videoPackets === 0) throw new Error(tm('tools.code.video.empty', '"{{name}}" has no video frames', { name: file.name }));
    }
    if (audio) {
      let first = Infinity;
      let last = -Infinity;
      for await (const p of new EncodedPacketSink(audio).packets(undefined, undefined, { metadataOnly: true })) {
        first = Math.min(first, p.timestamp);
        last = Math.max(last, p.timestamp + p.duration);
        audioPackets++;
      }
      if (sound) {
        if (audioPackets === 0) throw new Error(tm('tools.code.video.noAudio', '"{{name}}" has no sound', { name: file.name }));
        // A priming frame before zero is hidden by the edit list: the sound starts at zero.
        start = Math.max(0, first);
        end = last;
      }
    }
    const extraTracks = (await input.getTracks()).length - (video ? 1 : 0) - (audio ? 1 : 0);
    return { file, input, video, audio, start, end, videoPackets, audioPackets, extraTracks };
  } catch (err) {
    input.dispose();
    throw err;
  }
}

async function videoSettings(video: InputVideoTrack): Promise<VideoSettings> {
  return {
    codec: (await video.getCodec())!,
    width: await video.getCodedWidth(),
    height: await video.getCodedHeight(),
    rotation: await video.getRotation(),
    flip: await video.getFlip(),
    config: bytes((await video.getDecoderConfig())?.description),
  };
}

async function audioSettings(audio: InputAudioTrack | null): Promise<AudioSettings | null> {
  if (!audio) return null;
  return {
    codec: (await audio.getCodec())!,
    sampleRate: await audio.getSampleRate(),
    channels: await audio.getNumberOfChannels(),
    config: bytes((await audio.getDecoderConfig())?.description),
  };
}

/** Why the picture of `s` can't be copied after that of `f`, in words, or null when it can. */
function videoDifference(p: { name: string; first: string }, f: VideoSettings, s: VideoSettings): string | null {
  if (s.codec !== f.codec) return tm('tools.code.video.diffCodec', '“{{name}}” is {{codec}} video and “{{first}}” is {{firstCodec}}', { ...p, codec: codecName(s.codec), firstCodec: codecName(f.codec) });
  if (s.width !== f.width || s.height !== f.height) return tm('tools.code.video.diffSize', '“{{name}}” is {{size}} and “{{first}}” is {{firstSize}}', { ...p, size: `${s.width}×${s.height}`, firstSize: `${f.width}×${f.height}` });
  if (s.rotation !== f.rotation || s.flip !== f.flip) return tm('tools.code.video.diffRotation', '“{{name}}” is turned a different way than “{{first}}” (one was recorded upright, the other sideways)', p);
  if (!sameBytes(s.config, f.config)) return tm('tools.code.video.diffSettings', '“{{name}}” was recorded with different video settings than “{{first}}” (such as another frame rate or quality)', p);
  return null;
}

const layout = (n: number) => (n === 1 ? tm('tools.code.video.mono', 'mono') : n === 2 ? tm('tools.code.video.stereo', 'stereo') : tm('tools.code.video.channels', '{{count}} channels', { count: n }));
const describeSound = (x: AudioSettings) => `${codecName(x.codec)}, ${x.sampleRate / 1000} kHz, ${layout(x.channels)}`;

/** Why the sound of `s` can't be copied after that of `f`, in words, or null when it can. */
function audioDifference(p: { name: string; first: string }, f: AudioSettings | null, s: AudioSettings | null): string | null {
  if (!s !== !f) return s ? tm('tools.code.video.diffHasSound', '“{{name}}” has sound and “{{first}}” has none', p) : tm('tools.code.video.diffNoSound', '“{{name}}” has no sound and “{{first}}” has', p);
  if (s && f && (s.codec !== f.codec || s.sampleRate !== f.sampleRate || s.channels !== f.channels || !sameBytes(s.config, f.config))) {
    return tm('tools.code.video.diffSound', '“{{name}}” has different sound ({{sound}}) than “{{first}}” ({{firstSound}})', { ...p, sound: describeSound(s), firstSound: describeSound(f) });
  }
  return null;
}

/** Media is decoded only to re-encode it: say which clip this browser can't decode, and what it is. */
async function checkDecodable(clips: Clip[], track: 'video' | 'audio') {
  for (const clip of clips) {
    const t = clip[track];
    if (t && !(await t.canDecode())) {
      throw new Error(
        tm('tools.code.video.cannotDecode', '“{{name}}” is {{codec}}, which this browser can’t decode, so it can’t be re-encoded to match the other files. Another browser may be able to: Safari, or Chrome or Edge on Windows or Mac.', {
          name: clip.file.name,
          codec: codecName((await t.getCodec())!),
        }),
      );
    }
  }
}

export async function merge(files: StudioFile[], params: ParamValues, ctx: RunContext, sound = false): Promise<StudioFile[]> {
  const clips: Clip[] = [];
  try {
    for (const file of files) {
      throwIfAborted(ctx.signal);
      clips.push(await open(file, sound));
    }
    const first = clips[0]!;
    const mode: Mode = params.whenDifferent === 'stop' ? 'stop' : 'reencode';

    const firstVideo = first.video ? await videoSettings(first.video) : null;
    const firstAudio = await audioSettings(first.audio);
    let videoWhy: string | null = null;
    let audioWhy: string | null = null;
    for (const clip of clips.slice(1)) {
      const p = { name: clip.file.name, first: first.file.name };
      if (firstVideo && !videoWhy) videoWhy = videoDifference(p, firstVideo, await videoSettings(clip.video!));
      if (!audioWhy) audioWhy = audioDifference(p, firstAudio, await audioSettings(clip.audio));
    }
    const why = videoWhy ?? audioWhy;
    if (why && mode === 'stop') {
      throw new Error(
        sound
          ? tm('tools.code.video.cannotJoinAudio', 'These files can’t be joined without re-encoding: {{why}}. Choose “Re-encode what differs” to join them anyway.', { why })
          : tm('tools.code.video.cannotJoin', 'These videos can’t be joined without re-encoding: {{why}}. Choose “Re-encode what differs” to join them anyway.', { why }),
      );
    }
    const videoPlan: Plan = !firstVideo ? 'none' : videoWhy ? 'encode' : 'copy';
    const audioPlan: Plan = clips.every((c) => !c.audio) ? 'none' : audioWhy ? 'encode' : 'copy';
    if (videoPlan === 'encode') await checkDecodable(clips, 'video');
    if (audioPlan === 'encode') await checkDecodable(clips, 'audio');

    // The first file's format, except that browsers can't write MP3: re-encoded MP3s are saved as M4A.
    let container = containerFor(first.file.kind);
    if (container === 'mp3' && audioPlan === 'encode') container = 'm4a';

    if (clips.some((c) => c.extraTracks > 0)) {
      ctx.warn(tm('tools.code.video.extraTracks', 'Only the main video and sound tracks were kept. Other tracks (such as subtitles, timecode or a second sound track) were left out.'));
    }
    const result = await write(clips, { container, videoPlan, audioPlan, firstVideo, firstAudio, videoWhy, audioWhy }, params, ctx, sound);
    if (container !== containerFor(first.file.kind)) {
      ctx.warn(tm('tools.code.video.savedAsM4a', 'Saved as M4A: browsers can’t write MP3 files, and the sound had to be re-encoded.'));
    }
    return [result];
  } finally {
    for (const c of clips) c.input.dispose();
  }
}

interface Plans {
  container: Container;
  videoPlan: Plan;
  audioPlan: Plan;
  firstVideo: VideoSettings | null;
  firstAudio: AudioSettings | null;
  videoWhy: string | null;
  audioWhy: string | null;
}

/** One thing to add to the output: a packet or a decoded frame or sound, at its output time. */
interface Item {
  time: number;
  add: () => Promise<void>;
}

async function write(clips: Clip[], plans: Plans, params: ParamValues, ctx: RunContext, sound: boolean): Promise<StudioFile> {
  const { container, videoPlan, audioPlan, firstVideo } = plans;
  const first = clips[0]!;
  const out = await openOutput(ctx, container);
  const { output } = out;
  const total = clips.reduce((n, c) => n + (c.end - c.start), 0);

  // --- Picture
  let videoCopy: EncodedVideoPacketSource | null = null;
  let videoEncode: VideoSampleSource | null = null;
  /** Where re-encoded frames are drawn: the output size, black around frames of another shape. */
  let canvas: OffscreenCanvas | null = null;
  let context: OffscreenCanvasRenderingContext2D | null = null;
  if (videoPlan === 'copy') {
    videoCopy = new EncodedVideoPacketSource(firstVideo!.codec as VideoCodec);
    output.addVideoTrack(videoCopy, {
      rotation: firstVideo!.rotation as 0 | 90 | 180 | 270,
      flip: firstVideo!.flip,
      maximumPacketCount: clips.reduce((n, c) => n + c.videoPackets, 0),
    });
  } else if (videoPlan === 'encode') {
    // The first clip's size as shown (sideways phone video stands up); every frame is turned upright and fitted inside.
    const width = even(await first.video!.getDisplayWidth());
    const height = even(await first.video!.getDisplayHeight());
    const codec = await chooseVideoCodec(container, firstVideo!.codec, width, height);
    videoEncode = new VideoSampleSource({ codec, quality: QUALITY_HIGH });
    canvas = new OffscreenCanvas(width, height);
    context = canvas.getContext('2d', { alpha: false })!;
    output.addVideoTrack(videoEncode, { maximumPacketCount: clips.reduce((n, c) => n + c.videoPackets, 0) });
    ctx.warn(tm('tools.code.video.reencodedVideo', 'The picture was re-encoded ({{codec}}, {{size}}) because {{why}}. Re-encoding loses a little quality; clips of another shape have black bars.', { codec: codecName(codec), size: `${width}×${height}`, why: plans.videoWhy }));
  }

  // --- Sound
  let audioCopy: EncodedAudioPacketSource | null = null;
  let audioEncode: AudioSampleSource | null = null;
  let rate = 0;
  let channels = 0;
  if (audioPlan === 'copy') {
    audioCopy = new EncodedAudioPacketSource(plans.firstAudio!.codec as AudioCodec);
    output.addAudioTrack(audioCopy, container === 'mp4' || container === 'mov' || container === 'm4a' ? { maximumPacketCount: clips.reduce((n, c) => n + c.audioPackets, 0) } : {});
  } else if (audioPlan === 'encode') {
    // The first sound's rate and channels (or, if the first clip is silent, the next one's).
    const model = (await audioSettings(clips.find((c) => c.audio)!.audio))!;
    const chosen = await chooseAudioCodec(container, model.sampleRate, model.channels);
    rate = chosen.sampleRate;
    channels = model.channels;
    // The encoder takes one rate and layout throughout: every clip's sound is converted to it (resample.ts).
    audioEncode = new AudioSampleSource({ codec: chosen.codec, quality: QUALITY_HIGH, ...(chosen.codec === 'pcm-s16' ? { transform: { sampleFormat: 's16' as const } } : {}) });
    // Encoders write packets of 960 to 1024 samples: room for the index, generously.
    output.addAudioTrack(audioEncode, container === 'wav' ? {} : { maximumPacketCount: Math.ceil((total * rate) / 960) + 16 * clips.length + 64 });
    ctx.warn(tm('tools.code.video.reencodedAudio', 'The sound was re-encoded ({{codec}}) because {{why}}.', { codec: codecName(chosen.codec), why: plans.audioWhy }));
  }

  const videoConfig = videoCopy ? (await first.video!.getDecoderConfig())! : undefined;
  const audioConfig = audioCopy && first.audio ? ((await first.audio.getDecoderConfig()) ?? undefined) : undefined;
  let videoStarted = false;
  let audioStarted = false;
  let offset = 0;
  /** Where the sound written so far ends. */
  let audioEnd = -Infinity;
  let added = 0;

  /** Add converted sound (planar, at the output rate and layout) right after the sound so far, or at `at` if it is the first. */
  async function addSound(planes: Float32Array[], at: number) {
    const frames = planes[0]!.length;
    if (frames === 0) return;
    const data = new Float32Array(frames * channels);
    planes.forEach((p, c) => data.set(p, c * frames));
    const timestamp = audioEnd === -Infinity ? at : audioEnd;
    const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: channels, sampleRate: rate, timestamp });
    await audioEncode!.add(sample);
    sample.close();
    audioEnd = timestamp + frames / rate;
  }

  /** Silence from `from` to `to` (output time), in pieces of up to a second. */
  async function silence(from: number, to: number) {
    for (let t = from; to - t > 0.5 / rate; ) {
      const frames = Math.min(rate, Math.round((to - t) * rate));
      if (frames <= 0) break;
      await addSound(Array.from({ length: channels }, () => new Float32Array(frames)), t);
      t += frames / rate;
    }
  }

  async function* videoItems(clip: Clip, shift: number): AsyncGenerator<Item> {
    if (videoCopy) {
      for await (const packet of new EncodedPacketSink(clip.video!).packets()) {
        yield {
          time: packet.timestamp + shift,
          add: async () => {
            await videoCopy!.add(packet.clone({ timestamp: packet.timestamp + shift }), videoStarted ? undefined : { decoderConfig: videoConfig! });
            videoStarted = true;
          },
        };
      }
    } else if (videoEncode) {
      for await (const frame of new VideoSampleSink(clip.video!).samples()) {
        const time = frame.timestamp + shift;
        yield {
          time,
          add: async () => {
            let fitted: VideoSample | null = null;
            try {
              // Upright (the clip's rotation applied) and fitted inside the output size, black around it.
              context!.fillStyle = '#000';
              context!.fillRect(0, 0, canvas!.width, canvas!.height);
              frame.drawWithFit(context!, { fit: 'contain' });
              fitted = new VideoSample(canvas!, { timestamp: time, duration: frame.duration });
              await videoEncode!.add(fitted);
            } finally {
              fitted?.close();
              frame.close();
            }
          },
        };
      }
    }
  }

  async function* audioItems(clip: Clip, index: number, shift: number, clipEnd: number): AsyncGenerator<Item> {
    if (audioCopy && clip.audio) {
      for await (const packet of new EncodedPacketSink(clip.audio).packets()) {
        const at = packet.timestamp + shift;
        yield {
          time: at,
          add: async () => {
            // After the first clip, a frame that would start before the previous one ends is the hidden priming frame.
            if (index > 0 && at < audioEnd - 1e-6) return;
            await audioCopy!.add(packet.clone({ timestamp: at }), audioStarted ? undefined : { decoderConfig: audioConfig! });
            audioStarted = true;
            audioEnd = at + packet.duration;
          },
        };
      }
    } else if (audioEncode) {
      const clipStart = clipEnd - (clip.end - clip.start);
      const converter = new AudioConverter(rate, channels);
      if (clip.audio) {
        for await (const piece of new AudioSampleSink(clip.audio).samples()) {
          const at = piece.timestamp + shift;
          yield {
            time: at,
            add: async () => {
              try {
                // Only the clip's own span: not its priming before, nor sound running on past its picture.
                const from = Math.max(at, clipStart, audioEnd === -Infinity ? at : audioEnd);
                const to = Math.min(at + piece.duration, clipEnd);
                const startFrame = Math.max(0, Math.round((from - at) * piece.sampleRate));
                const endFrame = Math.min(piece.numberOfFrames, Math.round((to - at) * piece.sampleRate));
                if (endFrame - startFrame <= 0) return;
                const begin = at + startFrame / piece.sampleRate;
                // A gap before this sound (a clip whose sound starts late): silence.
                await silence(audioEnd === -Infinity ? clipStart : audioEnd, begin);
                const planes = Array.from({ length: piece.numberOfChannels }, (_, planeIndex) => {
                  const plane = new Float32Array(endFrame - startFrame);
                  piece.copyTo(plane, { planeIndex, format: 'f32-planar', frameOffset: startFrame, frameCount: endFrame - startFrame });
                  return plane;
                });
                await addSound(converter.convert(planes, piece.sampleRate), begin);
              } finally {
                piece.close();
              }
            },
          };
        }
      }
      // Fill whatever this clip's sound left of its span (all of it, for a clip without sound).
      yield { time: clipEnd, add: () => silence(audioEnd === -Infinity ? clipStart : audioEnd, clipEnd) };
    }
  }

  try {
    await output.start();
    for (const [i, clip] of clips.entries()) {
      const shift = offset - clip.start;
      const clipEnd = offset + (clip.end - clip.start);
      const vs = videoItems(clip, shift);
      const as = audioItems(clip, i, shift, clipEnd);
      let v = (await vs.next()).value as Item | undefined;
      let a = (await as.next()).value as Item | undefined;
      // Interleave by time, so the muxer never holds one track waiting for the other.
      while (v || a) {
        throwIfAborted(ctx.signal);
        const next = v && (!a || v.time <= a.time) ? v : a!;
        await next.add();
        if (++added % 32 === 0) ctx.progress(Math.min(0.99, next.time / total));
        if (next === v) v = (await vs.next()).value as Item | undefined;
        else a = (await as.next()).value as Item | undefined;
      }
      offset = clipEnd;
    }
    await output.finalize();
  } catch (err) {
    await out.abort();
    throw err;
  }
  ctx.progress(1);
  return out.close(stripMediaExtension(String(params.fileName ?? '').trim()) || (sound ? 'merged-audio' : 'merged'));
}
