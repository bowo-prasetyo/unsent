import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input } from 'mediabunny';
import { afterAll, describe, expect, it } from 'vitest';
import { detectKindFromBytes } from '../../core/detect';
import { executeInline } from '../../core/executor';
import type { FileKind, StudioFile } from '../../core/types';
import { createRegistry } from '..';
import { formatTime, parseTime } from './io';

/** Files made by scripts/make-video-fixtures.sh. */
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const file = (name: string): StudioFile => ({ name, kind: detectKindFromBytes(fixture(name)), blob: new Blob([fixture(name) as Uint8Array<ArrayBuffer>]) });

const registry = createRegistry();
const signal = new AbortController().signal;
const run = (op: string, names: string[], params = {}) => executeInline(registry, op, names.map(file), params, signal);

async function probe(blob: Blob) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const packets = async (t: NonNullable<typeof video> | NonNullable<typeof audio>) => {
      const out: { timestamp: number; key: boolean }[] = [];
      for await (const p of new EncodedPacketSink(t).packets(undefined, undefined, { metadataOnly: true })) out.push({ timestamp: p.timestamp, key: p.type === 'key' });
      return out;
    };
    return {
      format: (await input.getFormat()).name,
      duration: await input.computeDuration(),
      video: video ? await packets(video) : [],
      audioCodec: audio ? await audio.getCodec() : null,
      sampleRate: audio ? await audio.getSampleRate() : null,
    };
  } finally {
    input.dispose();
  }
}

describe('audio detection', () => {
  it.each([
    ['tone-1.m4a', 'm4a'],
    ['tone-1.mp3', 'mp3'],
    ['tone-48k.mp3', 'mp3'],
    ['tone-1.wav', 'wav'],
  ] as [string, FileKind][])('%s is %s', (name, kind) => {
    expect(detectKindFromBytes(fixture(name))).toBe(kind);
  });

  it('recognises MP3 frames without an ID3 tag, checking that a second frame follows', () => {
    const mp3 = fixture('tone-1.mp3');
    const firstFrame = mp3.indexOf(0xff, 10);
    expect(detectKindFromBytes(mp3.subarray(firstFrame))).toBe('mp3');
    // A lone frame header followed by anything else is not enough.
    const lone = new Uint8Array(2000);
    lone.set(mp3.subarray(firstFrame, firstFrame + 4));
    expect(detectKindFromBytes(lone)).toBe('unknown');
  });

  it('is offered the audio tools for sound files, and Extract audio for videos', () => {
    const ids = (kinds: FileKind[]) => registry.operationsFor(kinds).map((o) => o.id);
    expect(ids(['mp3', 'm4a'])).toContain('audio.merge');
    expect(ids(['wav'])).toContain('audio.trim');
    expect(ids(['mp4'])).toEqual(expect.arrayContaining(['video.trim', 'video.extract-audio']));
    expect(ids(['mp4'])).not.toContain('audio.trim');
  });
});

describe('times', () => {
  it.each([
    ['90', 90],
    ['12.5', 12.5],
    ['12,5', 12.5],
    ['1:30', 90],
    ['0:07.25', 7.25],
    ['1:02:03', 3723],
    [' 2:00 ', 120],
  ])('reads %j as %d seconds', (text, seconds) => {
    expect(parseTime(text)).toBe(seconds);
  });
  it.each(['', 'abc', '1:75', '-3', '1::2', '1:2:3:4'])('refuses %j', (text) => {
    expect(parseTime(text)).toBeNull();
  });
  it('writes times back as people read them', () => {
    expect([0, 7, 65.5, 3723].map(formatTime)).toEqual(['0:00', '0:07', '1:05.5', '1:02:03']);
  });
});

describe('video.trim', () => {
  it('cuts at key frames without re-encoding: exactly the frames asked for', async () => {
    // long.mp4 has a key frame every second.
    const { outputs, warnings } = await run('video.trim', ['long.mp4'], { start: '1', end: '2', precision: 'fast' });
    expect(outputs[0]!.name).toBe('long-trimmed.mp4');
    expect(outputs[0]!.kind).toBe('mp4');
    expect(warnings).toEqual([]);
    const p = await probe(outputs[0]!.blob);
    expect(p.duration).toBeCloseTo(1, 1);
    expect(p.video).toHaveLength(30);
    expect(p.video[0]).toEqual({ timestamp: 0, key: true });
  });

  it('between key frames, also copies the frames back to the key frame before, hidden, and says so', async () => {
    const { outputs, warnings } = await run('video.trim', ['long.mp4'], { start: '1.5', end: '2.5' });
    expect(warnings).toEqual([expect.stringMatching(/plays from 0:01\.5, but the file also holds the 0\.5 s before it/)]);
    const p = await probe(outputs[0]!.blob);
    // 15 frames from the key frame at 1 s (shown before zero, hidden), then the 30 asked for.
    expect(p.video).toHaveLength(45);
    expect(p.video[0]!.key).toBe(true);
    expect(p.video.filter((f) => f.timestamp >= 0)).toHaveLength(30);
    expect(p.duration).toBeCloseTo(1, 1);
  });

  it('keeps everything after the start when there is no end', async () => {
    const { outputs } = await run('video.trim', ['long.mp4'], { start: '3', end: '' });
    expect((await probe(outputs[0]!.blob)).duration).toBeCloseTo(1, 1);
  });

  it.each([
    [{ start: '5', end: '' }, /The start \(0:05\) is after the end of “long\.mp4”, which is 0:04 long/],
    [{ start: '2', end: '1' }, /The end \(0:01\) must come after the start \(0:02\)/],
  ])('refuses times outside the video: %j', async (params, message) => {
    await expect(run('video.trim', ['long.mp4'], params)).rejects.toThrow(message);
  });

  it('an exact cut needs an encoder (Node has none; the e2e tests run it in Chromium)', async () => {
    await expect(run('video.trim', ['long.mp4'], { start: '1.5', end: '2.5', precision: 'exact' })).rejects.toThrow(/can’t encode/);
  });
});

describe('audio.trim', () => {
  it.each([
    ['tone-1.m4a', 'MP4', 'aac'],
    ['tone-1.mp3', 'MP3', 'mp3'],
    ['tone-1.wav', 'WAVE', 'pcm-s16'],
  ])('%s: cut where asked, in the same format', async (name, format, codec) => {
    const { outputs, warnings } = await run('audio.trim', [name], { start: '0.25', end: '0.75' });
    expect(warnings).toEqual([]);
    expect(outputs[0]!.name).toBe(name.replace('-1.', '-1-trimmed.'));
    expect(outputs[0]!.kind).toBe(file(name).kind);
    expect(detectKindFromBytes(new Uint8Array(await outputs[0]!.blob.slice(0, 4096).arrayBuffer()))).toBe(file(name).kind);
    const p = await probe(outputs[0]!.blob);
    expect(p.format).toBe(format);
    expect(p.audioCodec).toBe(codec);
    // Cut between sound packets (about 26 ms of MP3 or AAC).
    expect(Math.abs(p.duration - 0.5)).toBeLessThan(0.06);
  });
});

describe('video.extract-audio', () => {
  it('saves the sound of a video as M4A, copied as it is', async () => {
    const { outputs } = await run('video.extract-audio', ['clip-1.mp4'], {});
    expect(outputs[0]!.name).toBe('clip-1.m4a');
    expect(outputs[0]!.kind).toBe('m4a');
    // An M4A, by its file type box, with no picture.
    expect(detectKindFromBytes(new Uint8Array(await outputs[0]!.blob.slice(0, 64).arrayBuffer()))).toBe('m4a');
    const p = await probe(outputs[0]!.blob);
    expect(p.video).toEqual([]);
    expect(p.audioCodec).toBe('aac');
    expect(p.duration).toBeCloseTo(1, 1);
  });

  it('says so for a video without sound', async () => {
    await expect(run('video.extract-audio', ['silent.mp4'], {})).rejects.toThrow(/"silent\.mp4" has no sound/);
  });
});

describe('audio.merge', () => {
  it.each([
    ['m4a', 'MP4'],
    ['mp3', 'MP3'],
    ['wav', 'WAVE'],
  ])('joins %s files in their format', async (ext, format) => {
    const { outputs, warnings } = await run('audio.merge', [`tone-1.${ext}`, `tone-2.${ext}`], { fileName: 'both' });
    expect(warnings).toEqual([]);
    expect(outputs[0]!.name).toBe(`both.${ext}`);
    expect(outputs[0]!.kind).toBe(ext);
    expect(detectKindFromBytes(new Uint8Array(await outputs[0]!.blob.slice(0, 4096).arrayBuffer()))).toBe(ext);
    const p = await probe(outputs[0]!.blob);
    expect(p.format).toBe(format);
    expect(Math.abs(p.duration - 1.5)).toBeLessThan(0.06);
  });

  it('asked not to re-encode, refuses files that don’t match, naming the difference', async () => {
    await expect(run('audio.merge', ['tone-1.mp3', 'tone-48k.mp3'], { whenDifferent: 'stop' })).rejects.toThrow(
      /These files can’t be joined without re-encoding: “tone-48k\.mp3” has different sound \(MP3, 48 kHz, mono\) than “tone-1\.mp3” \(MP3, 44\.1 kHz, mono\)/,
    );
    await expect(run('audio.merge', ['tone-1.mp3', 'tone-1.wav'], { whenDifferent: 'stop' })).rejects.toThrow(/“tone-1\.wav” has different sound \(PCM/);
  });
});

// ---------------------------------------------------------------------------
// Lossless, checked with ffmpeg: packets copied byte for byte, and the results decode cleanly.
// ---------------------------------------------------------------------------
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

describe.skipIf(!hasFfmpeg)('copied, not re-encoded (checked with ffmpeg)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unsent-audio-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const save = async (name: string, blob: Blob) => {
    const path = join(dir, name);
    writeFileSync(path, new Uint8Array(await blob.arrayBuffer()));
    return path;
  };
  const packetHashes = (path: string, stream: 'v' | 'a') => {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-i', path, '-map', `0:${stream}:0`, '-c', 'copy', '-f', 'framemd5', '-'], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    return r.stdout
      .split('\n')
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => l.split(',')[5]!.trim());
  };
  const decodesCleanly = (path: string) => {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'null', '-'], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
  };

  it('extracted sound is the video’s sound, packet for packet', async () => {
    const { outputs } = await run('video.extract-audio', ['clip-2.mp4'], {});
    const out = await save('extracted.m4a', outputs[0]!.blob);
    expect(packetHashes(out, 'a')).toEqual(packetHashes(await save('clip-2.mp4', file('clip-2.mp4').blob), 'a'));
    decodesCleanly(out);
  });

  it.each(['m4a', 'mp3', 'wav'])('merged %s: the files’ packets, in order', async (ext) => {
    const names = [`tone-1.${ext}`, `tone-2.${ext}`];
    const { outputs } = await run('audio.merge', names, { fileName: 'm' });
    const out = await save(`merged.${ext}`, outputs[0]!.blob);
    const inputs = await Promise.all(names.map((n) => save(n, file(n).blob)));
    const each = inputs.map((p) => packetHashes(p, 'a'));
    if (ext !== 'wav') {
      // AAC and MP3: the second file's hidden first packet (AAC priming, MP3 encoder delay) is dropped at the join.
      expect(packetHashes(out, 'a')).toEqual([...each[0]!, ...each[1]!.slice(1)]);
    } else {
      // PCM: the same samples, perhaps cut into packets of another length.
      const pcm = (p: string) => spawnSync('ffmpeg', ['-v', 'error', '-i', p, '-f', 's16le', '-'], { encoding: 'buffer' }).stdout;
      expect(pcm(out).equals(Buffer.concat(inputs.map(pcm)))).toBe(true);
    }
    decodesCleanly(out);
  });

  it('a fast video trim copies the frames it keeps, and decodes cleanly', async () => {
    const { outputs } = await run('video.trim', ['long.mp4'], { start: '1', end: '3' });
    const out = await save('trimmed.mp4', outputs[0]!.blob);
    const source = packetHashes(await save('long.mp4', file('long.mp4').blob), 'v');
    expect(packetHashes(out, 'v')).toEqual(source.slice(30, 90));
    decodesCleanly(out);
  });
});

describe('file info for sound files', () => {
  it.each([
    ['tone-1.m4a', 'aac'],
    ['tone-48k.mp3', 'mp3'],
    ['tone-1.wav', 'pcm-s16'],
  ])('%s: length, format, rate and channels, and the extension matches', async (name, codec) => {
    const { outputs } = await run('file.info', [name], { format: 'json' });
    const row = JSON.parse(await outputs[0]!.blob.text())[0] as Record<string, unknown>;
    expect(row).toMatchObject({ audio_codec: codec, channels: 1, sample_rate: name.includes('48k') ? 48000 : 44100 });
    expect(Math.abs((row.duration_seconds as number) - (name.includes('-1.') ? 1 : 0.5))).toBeLessThan(0.06);
    expect(row.extension_matches_content).toBe(true);
  });
});
