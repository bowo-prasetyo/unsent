import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input } from 'mediabunny';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { detectKindFromBytes } from '../../core/detect';
import { executeInline } from '../../core/executor';
import type { SpillTarget, StoredWriter } from '../../core/spill';
import type { FileKind, StudioFile } from '../../core/types';
import { createRegistry } from '..';

/** Synthetic clips made by scripts/make-video-fixtures.sh (ffmpeg: x264 with B-frames, x265, AAC). */
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const clip = (name: string): StudioFile => ({ name, kind: detectKindFromBytes(fixture(name)), blob: new Blob([fixture(name) as Uint8Array<ArrayBuffer>]) });

const registry = createRegistry();
const signal = new AbortController().signal;
const merge = (names: string[], params = {}, spill?: SpillTarget) => executeInline(registry, 'video.merge', names.map(clip), { fileName: 'merged', ...params }, signal, undefined, spill);

/** What a video file holds, read back with Mediabunny. */
async function probe(blob: Blob) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
  const video = (await input.getPrimaryVideoTrack())!;
  const audio = await input.getPrimaryAudioTrack();
  const count = async (t: typeof video | NonNullable<typeof audio>) => {
    let n = 0;
    for await (const _ of new EncodedPacketSink(t).packets(undefined, undefined, { metadataOnly: true })) n++;
    return n;
  };
  return {
    format: (await input.getFormat()).name,
    duration: await input.computeDuration(),
    videoCodec: await video.getCodec(),
    rotation: await video.getRotation(),
    size: [await video.getCodedWidth(), await video.getCodedHeight()],
    videoPackets: await count(video),
    audioPackets: audio ? await count(audio) : 0,
  };
}

describe('video detection', () => {
  it('recognises MP4 and QuickTime from their content, whatever the name', () => {
    expect(detectKindFromBytes(fixture('clip-1.mp4'))).toBe('mp4');
    expect(detectKindFromBytes(fixture('phone-1.mp4'))).toBe('mp4');
    expect(detectKindFromBytes(fixture('clip-3.mov'))).toBe('mov');
  });

  const box = (type: string, brands: string[]) => {
    const body = [type, '\0\0\0\0', ...brands].join('');
    return new Uint8Array([0, 0, 0, 8 + body.length, ...new TextEncoder().encode(`ftyp${body}`), 0, 0, 0, 8]);
  };
  it.each([
    [box('isom', ['isom', 'iso2', 'avc1', 'mp41']), 'mp4'],
    [box('mp42', ['mp42', 'isom']), 'mp4'],
    [box('M4V ', ['M4V ', 'mp42']), 'mp4'],
    [box('qt  ', ['qt  ']), 'mov'],
    [box('XAVC', ['XAVC', 'mp42']), 'mp4'],
    // Sound-only MP4 is M4A; protected iTunes purchases can't be read; images in the same container are not videos.
    [box('M4A ', ['M4A ', 'mp42', 'isom']), 'm4a'],
    [box('M4B ', ['M4B ', 'mp42', 'isom']), 'm4a'],
    [box('M4P ', ['M4P ', 'mp42', 'isom']), 'unknown'],
    [box('heic', ['mif1', 'heic']), 'heic'],
    [box('avif', ['avif', 'mif1', 'miaf']), 'avif'],
  ] as [Uint8Array, FileKind][])('%#: %s', (bytes, kind) => {
    expect(detectKindFromBytes(bytes)).toBe(kind);
  });

  it('recognises old QuickTime files that start with their movie box', () => {
    expect(detectKindFromBytes(new Uint8Array([0, 0, 0, 16, ...new TextEncoder().encode('moov'), 0, 0, 0, 8, 0, 0, 0, 0]))).toBe('mov');
    expect(detectKindFromBytes(new Uint8Array([0, 0, 0, 8, ...new TextEncoder().encode('wide'), 0, 0, 0, 8]))).toBe('mov');
  });

  it('is offered Merge videos for two or more videos, MP4 and MOV together', () => {
    const ids = (kinds: FileKind[]) => registry.operationsFor(kinds).map((o) => o.id);
    expect(ids(['mp4', 'mov'])[0]).toBe('video.merge');
    expect(ids(['mp4'])).not.toContain('video.merge');
  });
});

describe('video.merge', () => {
  it('joins clips end to end, in order, into the first clip’s format', async () => {
    const { outputs, warnings } = await merge(['clip-1.mp4', 'clip-2.mp4', 'clip-3.mov']);
    expect(outputs).toHaveLength(1);
    expect(outputs[0]!.name).toBe('merged.mp4');
    expect(outputs[0]!.kind).toBe('mp4');
    expect(warnings).toEqual([]);
    const p = await probe(outputs[0]!.blob);
    expect(p.format).toBe('MP4');
    expect(p.videoCodec).toBe('avc');
    // 1 s + 1.5 s + 0.5 s at 30 frames a second.
    expect(p.duration).toBeCloseTo(3, 3);
    expect(p.videoPackets).toBe(30 + 45 + 15);
    // Every sound packet but the hidden priming packets of the second and third clips.
    const [a, b, c] = await Promise.all(['clip-1.mp4', 'clip-2.mp4', 'clip-3.mov'].map(async (n) => (await probe(clip(n).blob)).audioPackets));
    expect(p.audioPackets).toBe(a! + b! + c! - 2);
  });

  it('keeps the first clip’s container: MOV in, MOV out', async () => {
    const { outputs } = await merge(['clip-3.mov', 'clip-1.mp4'], { fileName: 'holiday.mp4' });
    expect(outputs[0]!.name).toBe('holiday.mov');
    expect(outputs[0]!.kind).toBe('mov');
    expect((await probe(outputs[0]!.blob)).format).toBe('QuickTime File Format');
  });

  it('joins phone videos recorded in portrait (HEVC, stored sideways) and keeps them upright', async () => {
    const { outputs } = await merge(['phone-1.mp4', 'phone-2.mp4']);
    const p = await probe(outputs[0]!.blob);
    expect(p.videoCodec).toBe('hevc');
    expect(p.rotation).toBe(90);
    expect(p.duration).toBeCloseTo(1.2, 3);
  });

  it('writes to on-device storage at positions, as long batches do', async () => {
    const files = new Map<string, Uint8Array>();
    const disk: SpillTarget = {
      async open(): Promise<StoredWriter> {
        let bytes = new Uint8Array(0);
        const writeAt = (c: Uint8Array, at: number) => {
          if (at + c.length > bytes.length) {
            const grown = new Uint8Array(at + c.length);
            grown.set(bytes);
            bytes = grown;
          }
          bytes.set(c, at);
        };
        return {
          write: (c) => writeAt(c, bytes.length),
          writeAt,
          close: async (type) => {
            files.set('out', bytes);
            return { blob: new Blob([bytes], { type }), path: 's/out' };
          },
          abort: async () => undefined,
        };
      },
    };
    // The files are stamped with the time they were made, to the second (Mediabunny's creation
    // time): one clock for both, or the two differ whenever a second ends between them.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T00:00:00Z') });
    let onDisk, inMemory;
    try {
      onDisk = await merge(['clip-1.mp4', 'clip-2.mp4'], {}, disk);
      inMemory = await merge(['clip-1.mp4', 'clip-2.mp4']);
    } finally {
      vi.useRealTimers();
    }
    expect(files.get('out')).toBeDefined();
    expect(Buffer.from(await onDisk.outputs[0]!.blob.arrayBuffer()).equals(Buffer.from(await inMemory.outputs[0]!.blob.arrayBuffer()))).toBe(true);
  });

  it.each([
    ['wide.mp4', /“wide\.mp4” is 320×180 and “clip-1\.mp4” is 160×90/],
    ['rotated.mp4', /“rotated\.mp4” is turned a different way than “clip-1\.mp4”/],
    ['silent.mp4', /“silent\.mp4” has no sound and “clip-1\.mp4” has/],
    ['stereo.mp4', /“stereo\.mp4” has different sound \(AAC, 48 kHz, stereo\) than “clip-1\.mp4” \(AAC, 44\.1 kHz, mono\)/],
    ['phone-1.mp4', /“phone-1\.mp4” is HEVC \(H\.265\) video and “clip-1\.mp4” is H\.264/],
  ])('asked not to re-encode, refuses clips that don’t match, naming the difference: %s', async (other, why) => {
    const run = merge(['clip-1.mp4', other], { whenDifferent: 'stop' });
    await expect(run).rejects.toThrow(/can’t be joined without re-encoding/);
    await expect(merge(['clip-1.mp4', other], { whenDifferent: 'stop' })).rejects.toThrow(why);
  });

  // Re-encoding needs the browser's decoders and encoders (WebCodecs), which Node doesn't have: the
  // e2e tests (video.spec.ts) re-encode in Chromium. Here: without a decoder, the clip is named.
  it('re-encodes only with a decoder for the clips, and says which one it can’t decode', async () => {
    await expect(merge(['clip-1.mp4', 'wide.mp4'])).rejects.toThrow(/“clip-1\.mp4” is H\.264, which this browser can’t decode/);
  });

  it('refuses a file that isn’t a video, by name', async () => {
    const notVideo: StudioFile = { name: 'notes.mp4', kind: 'mp4', blob: new Blob(['not a video at all, just text pretending']) };
    await expect(executeInline(registry, 'video.merge', [clip('clip-1.mp4'), notVideo], { fileName: 'm' }, signal)).rejects.toThrow(/notes\.mp4/);
  });
});

// ---------------------------------------------------------------------------
// Lossless, checked independently with ffmpeg: the merged file's packets are
// the clips' packets, byte for byte (ffmpeg's per-packet MD5s), and ffmpeg
// decodes the whole result without an error. CI sets REQUIRE_FFMPEG.
// ---------------------------------------------------------------------------
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

it.runIf(process.env.REQUIRE_FFMPEG === '1')('has ffmpeg for the lossless checks', () => {
  expect(hasFfmpeg, 'ffmpeg is not installed').toBe(true);
});

describe.skipIf(!hasFfmpeg)('video.merge is lossless (checked with ffmpeg)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unsent-video-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const save = async (name: string, blob: Blob) => {
    const path = join(dir, name);
    writeFileSync(path, new Uint8Array(await blob.arrayBuffer()));
    return path;
  };
  /** MD5 of each packet of one stream, in order (ffmpeg -f framemd5 with stream copy). */
  const packetHashes = (path: string, stream: 'v' | 'a') => {
    const run = spawnSync('ffmpeg', ['-v', 'error', '-i', path, '-map', `0:${stream}:0`, '-c', 'copy', '-f', 'framemd5', '-'], { encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    return run.stdout
      .split('\n')
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => l.split(',')[5]!.trim());
  };

  it.each([
    [['clip-1.mp4', 'clip-2.mp4', 'clip-3.mov']],
    [['phone-1.mp4', 'phone-2.mp4']],
  ])('%j: every packet is copied unchanged', async (names) => {
    const { outputs } = await merge(names);
    const out = await save(outputs[0]!.name, outputs[0]!.blob);
    const inputs = await Promise.all(names.map((n) => save(n, clip(n).blob)));

    expect(packetHashes(out, 'v')).toEqual(inputs.flatMap((p) => packetHashes(p, 'v')));
    // Sound: every packet, except the priming packet that starts each clip after the first.
    expect(packetHashes(out, 'a')).toEqual(inputs.flatMap((p, i) => packetHashes(p, 'a').slice(i === 0 ? 0 : 1)));

    const decode = spawnSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'null', '-'], { encoding: 'utf8' });
    expect(decode.status).toBe(0);
    expect(decode.stderr).toBe('');
    const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=start_time', '-of', 'compact', out], { encoding: 'utf8' });
    // Both streams start at zero: the first clip's priming is hidden by an edit list, as in the source.
    expect([...probe.stdout.matchAll(/start_time=([\d.-]+)/g)].map((m) => Number(m[1]))).toEqual([0, 0]);
  });

  it('leaves out the location and other details recorded in the clips', async () => {
    const tags = (path: string) => spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags', '-of', 'compact', path], { encoding: 'utf8' }).stdout;
    expect(tags(await save('clip-1.mp4', clip('clip-1.mp4').blob))).toContain('location=+52.3676+004.9041/');
    const { outputs } = await merge(['clip-1.mp4', 'clip-2.mp4']);
    expect(tags(await save('merged-tags.mp4', outputs[0]!.blob))).not.toContain('location');
  });
});
