import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { createRegistry } from '..';
import { executeInline } from '../../core/executor';
import { defaultParams } from '../../core/params';
import type { ParamValues, StudioFile } from '../../core/types';
import { injectMetadata } from '../image/jpegMetadata';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { digest, digestBlob } from './digest';
import { renameOne, validatePattern, type RenameOptions } from './renamePattern';

const registry = createRegistry();
const signal = new AbortController().signal;
const run = (opId: string, inputs: StudioFile[], params: ParamValues = {}) =>
  executeInline(registry, opId, inputs, { ...defaultParams(registry.require(opId).params), ...params }, signal);
const enc = (s: string) => new TextEncoder().encode(s);

describe('digests', () => {
  it.each([
    ['', 'd41d8cd98f00b204e9800998ecf8427e'],
    ['abc', '900150983cd24fb0d6963f7d28e17f72'],
    ['The quick brown fox jumps over the lazy dog', '9e107d9d372bb6826bd81d3542a419d6'],
    ['a'.repeat(1000), 'cabe45dcc9ae5b66ba86600cca6b8ba8'],
  ])('md5(%j)', async (input, expected) => {
    expect(await digest('md5', enc(input))).toBe(expected);
  });

  it('crc32 and SHA', async () => {
    expect(await digest('crc32', enc('123456789'))).toBe('cbf43926');
    expect(await digest('sha256', enc('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await digest('sha1', enc('abc'))).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
    expect(await digest('sha512', enc('abc'))).toMatch(/^ddaf35a193617aba/);
  });

  it('streams across many chunks with the same result as hashing at once', async () => {
    // 3 MB in 977 odd-sized parts, so chunk boundaries fall everywhere.
    const parts: Uint8Array[] = [];
    let total = 0;
    for (let i = 0; total < 3_000_000; i++) {
      const part = new Uint8Array(1 + ((i * 7919) % 6000)).map((_, j) => (i * 31 + j) & 0xff);
      parts.push(part);
      total += part.length;
    }
    const whole = new Uint8Array(total);
    let o = 0;
    for (const p of parts) {
      whole.set(p, o);
      o += p.length;
    }
    const expected = createHash('sha256').update(whole).digest('hex');
    const seen: number[] = [];
    const got = await digestBlob('sha256', new Blob(parts as Uint8Array<ArrayBuffer>[]), { onBytes: (b) => seen.push(b) });
    expect(got).toBe(expected);
    expect(seen.at(-1)).toBe(total);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });

  it('can be cancelled mid-file', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(digestBlob('sha256', new Blob([new Uint8Array(10)]), { signal: controller.signal })).rejects.toThrow('Cancelled');
  });
});

describe('rename patterns', () => {
  const base: RenameOptions = { pattern: '{name}.{ext}', find: '', replace: '', regex: false, caseMode: 'keep', start: 1 };
  const file = { name: 'trip/IMG 0042.JPG', kind: 'jpeg', lastModified: new Date(2024, 6, 9, 14, 5, 3).getTime() };

  it.each<[Partial<RenameOptions>, string]>([
    [{}, 'trip/IMG 0042.JPG'],
    [{ pattern: 'holiday-{n:3}.{ext}' }, 'trip/holiday-003.JPG'],
    [{ pattern: '{date}_{time}_{name}.{ext}' }, 'trip/2024-07-09_14-05-03_IMG 0042.JPG'],
    [{ find: 'IMG ', replace: 'photo-' }, 'trip/photo-0042.JPG'],
    [{ find: '(\\d+)', replace: '#$1', regex: true }, 'trip/IMG #0042.JPG'],
    [{ caseMode: 'lower' }, 'trip/img 0042.jpg'],
    [{ caseMode: 'slug' }, 'trip/img-0042.jpg'],
    [{ pattern: '{type}/{name}' }, 'trip/jpeg-IMG 0042'],
    [{ pattern: '{name}.' }, 'trip/IMG 0042'],
  ])('%j', (opts, expected) => {
    expect(renameOne(file, 2, { ...base, ...opts })).toBe(expected);
  });

  it('slugs accented names', () => {
    expect(renameOne({ name: 'Café Crème!.PNG', kind: 'png' }, 0, { ...base, caseMode: 'slug' })).toBe('cafe-creme.png');
  });

  it('validates tokens', () => {
    expect(validatePattern('{name}-{nope}')).toBe('Unknown token {nope}');
    expect(validatePattern('{name}-{n:4}.{ext}')).toBeNull();
    expect(validatePattern(' ')).toMatch(/Enter a pattern/);
  });
});

describe('file operations', () => {
  const files: StudioFile[] = [
    { name: 'a.txt', kind: 'text', blob: new Blob(['abc']) },
    { name: 'b.txt', kind: 'text', blob: new Blob(['abc']) },
  ];

  it('batch-renames with numbering and de-duplicates collisions', async () => {
    const { outputs } = await run('file.rename', files, { pattern: 'doc.{ext}' });
    expect(outputs.map((o) => o.name)).toEqual(['doc.txt', 'doc (2).txt']);
    expect(outputs[0]!.blob).toBe(files[0]!.blob);
  });

  it('rejects an invalid regex', async () => {
    await expect(run('file.rename', files, { find: '(', regex: true })).rejects.toThrow(/Find:/);
  });

  it('writes a sha256sum-compatible checksum file', async () => {
    const { outputs } = await run('file.hash', files);
    expect(outputs[0]).toMatchObject({ name: 'SHA256SUMS.txt', kind: 'text' });
    const h = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    expect(await outputs[0]!.blob.text()).toBe(`${h}  a.txt\n${h}  b.txt\n`);
  });

  it('verifies against an expected checksum', async () => {
    const { outputs } = await run('file.hash', files.slice(0, 1), { format: 'json', algorithm: 'md5', expected: '900150983CD24FB0D6963F7D28E17F72' });
    expect(JSON.parse(await outputs[0]!.blob.text())).toEqual([{ file: 'a.txt', size: 3, algorithm: 'MD5', hash: '900150983cd24fb0d6963f7d28e17f72', matches_expected: true }]);
  });

  it('reports true types, mismatched extensions and kind-specific details', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    pdf.addPage();
    pdf.setTitle('Report');
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x07, 0x80, 0, 0, 0x04, 0x38]);
    const inputs: StudioFile[] = [
      { name: 'doc.pdf', kind: 'pdf', blob: new Blob([(await pdf.save()) as Uint8Array<ArrayBuffer>]), lastModified: Date.UTC(2024, 0, 1) },
      { name: 'photo.jpg', kind: 'png', blob: new Blob([png]) },
      { name: 'notes.txt', kind: 'text', blob: new Blob(['a\r\nb\r\n']) },
      { name: 'blob.bin', kind: 'unknown', blob: new Blob([new Uint8Array([0, 1])]) },
    ];
    const { outputs, warnings } = await run('file.info', inputs, { format: 'json' });
    const rows = JSON.parse(await outputs[0]!.blob.text());
    expect(outputs[0]!.name).toBe('file-info.json');
    expect(rows[0]).toMatchObject({ file: 'doc.pdf', type: 'pdf', mime: 'application/pdf', extension_matches_content: true, pages: 2, title: 'Report', encrypted: false, modified: '2024-01-01T00:00:00.000Z' });
    expect(rows[1]).toMatchObject({ file: 'photo.jpg', type: 'png', extension_matches_content: false, width: 1920, height: 1080 });
    expect(rows[2]).toMatchObject({ type: 'text', encoding: 'UTF-8', lines: 2, line_endings: 'CRLF (Windows)' });
    expect(rows[3]).toMatchObject({ type: 'other', mime: null, extension_matches_content: null });
    expect(warnings[0]).toMatch(/1 file\(s\) have an extension that does not match/);
  });

  it('flags photos that contain GPS location', async () => {
    // Exif with Make + GPS IFD pointer, big-endian.
    const u16 = (n: number) => [n >> 8, n & 0xff];
    const u32 = (n: number) => [n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
    const make = [...enc('Cam\0')];
    const tiff = [0x4d, 0x4d, ...u16(42), ...u32(8), ...u16(2), ...u16(0x010f), ...u16(2), ...u32(4), ...make, ...u16(0x8825), ...u16(4), ...u32(1), ...u32(0), ...u32(0)];
    const payload = [...enc('Exif\0\0'), ...tiff];
    const exif = new Uint8Array([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload]);
    const sof = [0xff, 0xc0, 0, 11, 8, 0, 100, 0, 200, 1, 1, 0x11, 0];
    const jpeg = injectMetadata(new Uint8Array([0xff, 0xd8, ...sof, 0xff, 0xda, 0, 2, 0xff, 0xd9]), { exif, icc: [] });
    const { outputs, warnings } = await run('file.info', [{ name: 'p.jpg', kind: 'jpeg', blob: new Blob([jpeg as Uint8Array<ArrayBuffer>]) }], { format: 'json' });
    expect(JSON.parse(await outputs[0]!.blob.text())[0]).toMatchObject({ width: 200, height: 100, camera: 'Cam', gps_location: true });
    expect(warnings[0]).toMatch(/GPS location/);
  });
});

describe('file info for HEIC photos', () => {
  const heic = (name: string): StudioFile => {
    const bytes = new Uint8Array(readFileSync(new URL(`../image/fixtures/${name}`, import.meta.url)));
    return { name, kind: 'heic', blob: new Blob([bytes as Uint8Array<ArrayBuffer>]) };
  };
  const info = async (name: string) => {
    const { outputs } = await run('file.info', [heic(name)], { format: 'json' });
    return JSON.parse(await outputs[0]!.blob.text())[0] as Record<string, unknown>;
  };

  it('reads the camera and whether the photo reveals its location, from the EXIF item', async () => {
    // scripts/make-heic-fixtures.py writes Make "UnsentTestCam" and a GPS position.
    expect(await info('photo.heic')).toMatchObject({ width: 64, height: 48, camera: 'UnsentTestCam', gps_location: true, orientation: 1 });
  });

  it('reports orientation from the HEIF rotation and mirroring, as EXIF numbers', async () => {
    expect((await info('rotated.heic')).orientation).toBe(6); // taken upright: stored sideways, turned 90° clockwise
    expect((await info('grid.heic')).orientation).toBe(6); // irot 3: 270° anti-clockwise
    // irot 1 then imir 0 (top-to-bottom): a transpose, which keeps the top-left corner where it is.
    expect((await info('grid-transformed.heic')).orientation).toBe(5);
  });

  it('names the colour profile', async () => {
    expect((await info('display-p3.heic')).colour_profile).toBe('Display P3 (Unsent test)');
    expect((await info('p3-nclx.heic')).colour_profile).toBe('Display P3');
    expect((await info('photo.heic')).colour_profile).toBe('BT.709 / sRGB');
  });

  it('says when a photo has no EXIF, and when it cannot be read', async () => {
    expect(await info('grid.heic')).toMatchObject({ camera: null, gps_location: false });
    const broken = await run('file.info', [{ name: 'x.heic', kind: 'heic', blob: new Blob([new Uint8Array(64)]) }], { format: 'json' });
    expect(JSON.parse(await broken.outputs[0]!.blob.text())[0].error).toMatch(/Could not read HEIC structure/);
  });
});
