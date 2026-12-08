/**
 * Sound converted to one sample rate and channel layout, as an encoder needs
 * when files with different sound are joined. Streaming: pieces of decoded
 * sound go in one after another, and interpolation carries across the edges
 * of pieces, so the joins between pieces are seamless.
 *
 * Channels: mono is copied to every channel, other layouts are averaged down
 * to mono, and otherwise channels are matched in order (repeating if there
 * are fewer). Rate: linear interpolation, as browsers' own resampling for
 * Web Audio playback does; at the same rate the samples pass unchanged.
 */
export class AudioConverter {
  /** The last frame of the previous piece, per channel: the left neighbour for interpolating across the edge. */
  private prev: Float32Array | null = null;
  /** Where the next output frame falls, in input frames from the start of the next piece (-1..0 is between `prev` and it). */
  private position = 0;

  constructor(
    readonly sampleRate: number,
    readonly channels: number,
  ) {}

  /** Convert one piece: planar channels of `input` at `inputRate`. Returns planar channels at the target rate. */
  convert(input: Float32Array[], inputRate: number): Float32Array[] {
    const frames = input[0]?.length ?? 0;
    const mixed = mix(input, this.channels);
    const step = inputRate / this.sampleRate;
    let count = 0;
    for (let t = this.position; t <= frames - 1 + 1e-9; t += step) count++;
    const out = mixed.map(() => new Float32Array(count));
    let t = this.position;
    for (let i = 0; i < count; i++, t += step) {
      const lower = Math.floor(t);
      const fraction = t - lower;
      for (let c = 0; c < this.channels; c++) {
        const data = mixed[c]!;
        const a = lower < 0 ? (this.prev?.[c] ?? data[0]!) : data[lower]!;
        const b = fraction === 0 ? a : data[Math.min(lower + 1, frames - 1)]!;
        out[c]![i] = a + fraction * (b - a);
      }
    }
    if (frames > 0) {
      this.position = t - frames;
      this.prev = Float32Array.from(mixed, (d) => d[frames - 1]!);
    }
    return out;
  }
}

function mix(input: Float32Array[], channels: number): Float32Array[] {
  const from = input.length;
  if (from === channels) return input;
  const frames = input[0]?.length ?? 0;
  if (from === 1) return Array.from({ length: channels }, () => input[0]!);
  if (channels === 1) {
    const mono = new Float32Array(frames);
    for (const data of input) for (let i = 0; i < frames; i++) mono[i]! += data[i]! / from;
    return [mono];
  }
  return Array.from({ length: channels }, (_, c) => input[c % from]!);
}
