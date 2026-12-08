import { describe, expect, it } from 'vitest';
import { AudioConverter } from './resample';

const tone = (frames: number, rate: number, hz = 440) => Float32Array.from({ length: frames }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate));
const pieces = (data: Float32Array, sizes: number[]) => {
  const out: Float32Array[] = [];
  let at = 0;
  for (const n of sizes) out.push(data.subarray(at, (at += n)));
  return out;
};
const concat = (parts: Float32Array[]) => {
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) all.set(p, (at += p.length) - p.length);
  return all;
};

describe('AudioConverter', () => {
  it('passes sound at the same rate and layout through unchanged', () => {
    const data = tone(1000, 44100);
    const out = pieces(data, [300, 1, 699]).map((p) => new AudioConverter(44100, 1).convert([p], 44100)[0]!);
    expect(concat(out)).toEqual(data);
  });

  it('gives the same result whether the sound comes in one piece or many (seamless edges)', () => {
    const data = tone(4800, 48000);
    const whole = new AudioConverter(44100, 1).convert([data], 48000)[0]!;
    const converter = new AudioConverter(44100, 1);
    const parts = concat(pieces(data, [1024, 1024, 7, 1500, 1245]).map((p) => converter.convert([p], 48000)[0]!));
    expect(parts.length).toBe(whole.length);
    for (let i = 0; i < whole.length; i++) expect(parts[i]).toBeCloseTo(whole[i]!, 5);
  });

  it('resamples to the length the new rate gives, keeping the tone', () => {
    const out = new AudioConverter(44100, 1).convert([tone(48000, 48000)], 48000)[0]!;
    expect(Math.abs(out.length - 44100)).toBeLessThanOrEqual(1);
    // The same 440 Hz tone, now at 44.1 kHz: within linear interpolation's error.
    const expected = tone(out.length, 44100);
    const worst = out.reduce((m, v, i) => Math.max(m, Math.abs(v - expected[i]!)), 0);
    expect(worst).toBeLessThan(0.01);
  });

  it('copies mono to both channels, and averages stereo to mono', () => {
    const mono = Float32Array.from([0.5, -0.5]);
    expect(new AudioConverter(8000, 2).convert([mono], 8000)).toEqual([mono, mono]);
    const left = Float32Array.from([1, 0]);
    const right = Float32Array.from([0, 1]);
    expect(new AudioConverter(8000, 1).convert([left, right], 8000)).toEqual([Float32Array.from([0.5, 0.5])]);
  });
});
