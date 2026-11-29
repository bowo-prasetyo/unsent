import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectKindFromBytes } from '../../core/detect';
import { createRegistry } from '..';
import { outputFormatFor } from './formats';
import { decodeHeic } from './heic';
import { readImageSize } from './imageInfo';

/** Synthetic iPhone-style photos made by scripts/make-heic-fixtures.py (libheif + x265). */
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const photo = fixture('photo.heic');
const rotated = fixture('rotated.heic');

const ftyp = (major: string, ...compatible: string[]) => {
  const brands = [major, '\0\0\0\0', ...compatible].join('');
  const size = 8 + brands.length;
  return new Uint8Array([0, 0, 0, size, ...new TextEncoder().encode(`ftyp${brands}`), 0, 0, 0, 0]);
};

describe('HEIC', () => {
  it('is recognised from its content, and told apart from AVIF', () => {
    expect(detectKindFromBytes(photo)).toBe('heic');
    expect(detectKindFromBytes(ftyp('heic', 'mif1', 'heic'))).toBe('heic');
    expect(detectKindFromBytes(ftyp('mif1', 'mif1', 'heic'))).toBe('heic');
    expect(detectKindFromBytes(ftyp('heix'))).toBe('heic');
    expect(detectKindFromBytes(ftyp('avif', 'mif1', 'miaf'))).toBe('avif');
    expect(detectKindFromBytes(ftyp('mif1', 'mif1', 'avif'))).toBe('avif');
    // An MP4 video is also "ftyp", but not an image.
    expect(detectKindFromBytes(ftyp('isom', 'isom', 'mp41'))).toBe('unknown');
  });

  it('reports its stored size from the header, without decoding', () => {
    expect(readImageSize(photo)).toEqual({ width: 64, height: 48 });
  });

  it('decodes to RGBA pixels', async () => {
    const { width, height, data } = await decodeHeic(photo, 'photo.heic');
    expect([width, height]).toEqual([64, 48]);
    expect(data.length).toBe(64 * 48 * 4);
    // The white block marks the top-left corner (HEVC is lossy, so near-white).
    expect([...data.slice(0, 3)].every((v) => v > 235)).toBe(true);
    expect([...data.slice((64 - 1) * 4, (64 - 1) * 4 + 3)].every((v) => v > 235)).toBe(false);
  });

  it('decodes rotated photos upright', async () => {
    const { width, height, data } = await decodeHeic(rotated, 'rotated.heic');
    // Stored 64×48 with a 90° clockwise turn: displayed 48 wide, 64 tall, marker at the top right.
    expect([width, height]).toEqual([48, 64]);
    const topRight = (width - 1) * 4;
    expect([...data.slice(topRight, topRight + 3)].every((v) => v > 235)).toBe(true);
    expect([...data.slice(0, 3)].every((v) => v > 235)).toBe(false);
  });

  it('fails with a message that names the file', async () => {
    await expect(decodeHeic(ftyp('heic'), 'broken.heic')).rejects.toThrow(/"broken.heic" could not be read as a HEIC photo/);
  });

  it('becomes JPEG when "same format" is asked for, since HEIC cannot be written', () => {
    expect(outputFormatFor('heic', 'same')).toBe('jpeg');
    expect(outputFormatFor('heic', 'png')).toBe('png');
  });

  it('gets the image tools that can read it, but not lossless metadata removal', () => {
    const ids = createRegistry().operationsFor(['heic']).map((o) => o.id);
    expect(ids).toEqual(expect.arrayContaining(['image.convert', 'image.resize', 'image.compress', 'pdf.from-images']));
    expect(ids).not.toContain('image.strip-metadata');
  });
});
