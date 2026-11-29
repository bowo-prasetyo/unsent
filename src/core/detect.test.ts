import { describe, expect, it } from 'vitest';
import { detectKind, detectKindFromBytes, replaceExtension, withSuffix } from './detect';

const bytes = (...xs: (number | string)[]) =>
  new Uint8Array(xs.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));

describe('detectKindFromBytes', () => {
  it.each([
    ['pdf', bytes('%PDF-1.7\n')],
    ['pdf', bytes(0xef, 0xbb, 0xbf, '%PDF-1.4')],
    ['png', bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0)],
    ['jpeg', bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10)],
    ['webp', bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 ')],
    ['gif', bytes('GIF89a', 0, 0)],
    ['avif', bytes(0, 0, 0, 0x1c, 'ftypavif', 0, 0)],
    ['zip', bytes('PK', 3, 4, 0, 0)],
    ['unknown', bytes('hello world')],
    ['unknown', bytes(1, 2)],
  ] as const)('detects %s', (kind, data) => {
    expect(detectKindFromBytes(data)).toBe(kind);
  });

  it('ignores the file extension', async () => {
    const png = new File([bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a)], 'photo.jpg');
    expect(await detectKind(png)).toBe('png');
  });
});

describe('file names', () => {
  it('replaces extensions', () => {
    expect(replaceExtension('a.b.png', 'webp')).toBe('a.b.webp');
    expect(replaceExtension('noext', 'pdf')).toBe('noext.pdf');
    expect(replaceExtension('.hidden', 'txt')).toBe('.hidden.txt');
  });
  it('adds suffixes', () => {
    expect(withSuffix('doc.pdf', '-p1')).toBe('doc-p1.pdf');
    expect(withSuffix('img.png', '-small', 'webp')).toBe('img-small.webp');
  });
});
