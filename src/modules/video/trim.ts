import { Conversion, EncodedAudioPacketSource, EncodedPacketSink, type DiscardedTrack, type Input } from 'mediabunny';
import { throwIfAborted } from '../../core/executor';
import type { ParamValues, RunContext, StudioFile } from '../../core/types';
import { tm } from '../../i18n/messages';
import { chooseVideoCodec, codecName, containerFor, formatTime, openInput, openOutput, parseTime, stripMediaExtension, type Container } from './io';

/**
 * Trim a video or sound file to a part, and extract the sound of a video.
 * Both are Mediabunny conversions: packets are copied where they can be.
 *
 * Trimming by copying cuts between packets. Sound packets are short (about
 * 20 ms), so sound is cut where asked; WAV, being uncompressed, to the sample. A video can only start at a key frame
 * (a frame that doesn't depend on earlier ones, typically one every one to
 * five seconds), so a fast trim also copies the frames from the key frame
 * before the start, and the file's edit list hides them: players start at
 * the time asked, though the file holds a little more. An exact trim
 * re-encodes the picture instead, so it starts on the frame asked for; the
 * sound is still copied.
 *
 * Metadata tags (location, device) are not copied, as when merging.
 */

/** Uncompressed sound that WAV holds as it is (big-endian PCM, from some cameras, stays in M4A). */
const WAV_CODECS = new Set(['pcm-s16', 'pcm-s24', 'pcm-s32', 'pcm-f32', 'pcm-f64', 'pcm-u8', 'ulaw', 'alaw']);

/** Why a conversion left a track out, as words for the user. */
function discarded(name: string, d: DiscardedTrack): string {
  const p = { name };
  switch (d.reason) {
    case 'undecodable_source_codec':
      return tm('tools.code.video.trackCannotDecode', '“{{name}}” uses a format this browser can’t decode, so it can’t be re-encoded. Another browser may be able to: Safari, or Chrome or Edge on Windows or Mac.', p);
    case 'no_encodable_target_codec':
      return tm('tools.code.video.trackCannotEncode', 'This browser can’t encode the format needed for “{{name}}”. Try a recent version of Chrome, Edge, Firefox or Safari.', p);
    default:
      return tm('tools.code.video.trackCannotCopy', 'Part of “{{name}}” couldn’t be copied into the new file.', p);
  }
}

async function run(input: Input, file: StudioFile, ctx: RunContext, container: Container, base: string, options: Omit<Parameters<typeof Conversion.init>[0], 'input' | 'output'>) {
  const out = await openOutput(ctx, container);
  try {
    const conversion = await Conversion.init({ input, output: out.output, tracks: 'primary', tags: {}, showWarnings: false, ...options });
    const lost = conversion.discardedTracks.find((d) => d.reason !== 'discarded_by_user');
    if (lost || !conversion.isValid) throw new Error(lost ? discarded(file.name, lost) : tm('tools.code.video.nothingToWrite', '“{{name}}” has nothing that can be written to the new file', { name: file.name }));
    conversion.onProgress = (p) => ctx.progress(Math.min(0.99, p));
    const abort = () => void conversion.cancel();
    ctx.signal.addEventListener('abort', abort);
    try {
      await conversion.execute();
    } finally {
      ctx.signal.removeEventListener('abort', abort);
    }
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError');
  } catch (err) {
    await out.abort();
    throw err;
  }
  ctx.progress(1);
  return out.close(base);
}

export async function trim(files: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const file = files[0]!;
  const input = openInput(file);
  try {
    let duration: number;
    try {
      duration = await input.computeDuration();
    } catch {
      throw new Error(tm('tools.code.video.unreadableMedia', '"{{name}}" could not be read as a video or sound file', { name: file.name }));
    }
    const start = parseTime(String(params.start ?? '')) ?? 0;
    const endText = String(params.end ?? '').trim();
    const end = Math.min(endText ? (parseTime(endText) ?? duration) : duration, duration);
    if (start >= duration) {
      throw new Error(tm('tools.code.video.startAfterEnd', 'The start ({{start}}) is after the end of “{{name}}”, which is {{duration}} long', { start: formatTime(start), name: file.name, duration: formatTime(duration) }));
    }
    if (end <= start) throw new Error(tm('tools.code.video.endBeforeStart', 'The end ({{end}}) must come after the start ({{start}})', { end: formatTime(end), start: formatTime(start) }));

    const video = await input.getPrimaryVideoTrack();
    const exact = params.precision === 'exact' && !!video;
    const container = containerFor(file.kind);
    if (video && !exact) {
      // Where the copied picture really starts: the key frame at or before the start.
      const key = await new EncodedPacketSink(video).getKeyPacket(start, { metadataOnly: true });
      if (key && start - key.timestamp > 0.05) {
        ctx.warn(
          tm('tools.code.video.trimFromKeyFrame', 'The video plays from {{start}}, but the file also holds the {{extra}} s before it, back to the nearest key frame (hidden by players). Choose “Exact” to cut there precisely, by re-encoding.', {
            start: formatTime(start),
            extra: (start - key.timestamp).toFixed(1),
          }),
        );
      }
    }
    const codec = exact ? await chooseVideoCodec(container, (await video!.getCodec()) ?? null, await video!.getDisplayWidth(), await video!.getDisplayHeight()) : undefined;
    if (exact) ctx.warn(tm('tools.code.video.trimReencoded', 'The picture was re-encoded ({{codec}}) to start exactly at {{start}}; the sound was copied.', { codec: codecName(codec!), start: formatTime(start) }));
    const base = `${stripMediaExtension(file.name)}-trimmed`;
    if (container === 'mp3') return [await trimMp3(input, ctx, base, start, end)];
    return [
      await run(input, file, ctx, container, base, {
        trim: { start, end },
        video: exact ? { forceTranscode: true, codec } : undefined,
        // WAV: uncompressed samples, cut to the sample (Mediabunny reads and writes PCM itself; no codec involved).
        copy: container === 'wav' ? false : {},
      }),
    ];
  } finally {
    input.dispose();
  }
}

/**
 * MP3 is cut between frames (26 ms at 44.1 kHz), as MP3 cutters do: the frames from the one
 * playing at the start to the one playing at the end are copied. MP3 can't hide frames before
 * the start, so none is added for the bit reservoir: the first frame may decode as a moment of
 * silence.
 */
async function trimMp3(input: Input, ctx: RunContext, base: string, start: number, end: number): Promise<StudioFile> {
  const track = (await input.getPrimaryAudioTrack())!;
  const config = (await track.getDecoderConfig())!;
  const out = await openOutput(ctx, 'mp3');
  const source = new EncodedAudioPacketSource('mp3');
  out.output.addAudioTrack(source);
  try {
    await out.output.start();
    let first: number | null = null;
    for await (const packet of new EncodedPacketSink(track).packets()) {
      throwIfAborted(ctx.signal);
      if (packet.timestamp + packet.duration <= start + 1e-6) continue;
      if (packet.timestamp >= end - 1e-6) break;
      first ??= packet.timestamp;
      await source.add(packet.clone({ timestamp: packet.timestamp - first }), first === packet.timestamp ? { decoderConfig: config } : undefined);
      ctx.progress(Math.min(0.99, (packet.timestamp - start) / (end - start)));
    }
    await out.output.finalize();
  } catch (err) {
    await out.abort();
    throw err;
  }
  ctx.progress(1);
  return out.close(base);
}

export async function extractAudio(files: StudioFile[], _params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const file = files[0]!;
  const input = openInput(file);
  try {
    let codec: string | null;
    try {
      codec = (await (await input.getPrimaryAudioTrack())?.getCodec()) ?? null;
    } catch {
      throw new Error(tm('tools.code.video.unreadable', '"{{name}}" could not be read as an MP4 or MOV video', { name: file.name }));
    }
    if (!codec) throw new Error(tm('tools.code.video.noAudio', '"{{name}}" has no sound', { name: file.name }));
    // M4A holds the sound of nearly every video (AAC, and also MP3, Opus, FLAC, ALAC). Uncompressed sound (cameras) goes to WAV.
    const container: Container = WAV_CODECS.has(codec) ? 'wav' : 'm4a';
    return [await run(input, file, ctx, container, stripMediaExtension(file.name), { video: { discard: true }, copy: { mode: 'forced' } })];
  } finally {
    input.dispose();
  }
}
