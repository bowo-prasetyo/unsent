import { describe, expect, it } from 'vitest';
import { detectKind, detectKindFromBytes, replaceExtension, withSuffix } from './detect';

const bytes = (...xs: (number | string)[]) =>
  new Uint8Array(xs.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));

describe('detectKindFromBytes', () => {
  it.each([
    ['pdf', bytes('%PDF-1.7\n')],
    ['pdf', bytes(0x00, 0x01, 0x02, 0xff, '%PDF-1.4')],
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

describe('text formats', () => {
  const kindOf = (text: string, name: string) => detectKind(new Blob([text]), name);

  it.each([
    ['data.json', '{"a": 1}', 'json'],
    ['data.txt', '  [1, 2]', 'json'],
    ['data.json', 'not json at all', 'text'],
    ['feed.xml', '<rss></rss>', 'xml'],
    ['noext', '<?xml version="1.0"?><a/>', 'xml'],
    ['icon.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'svg'],
    ['icon.xml', '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>', 'svg'],
    ['noext', '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd" [ <!ENTITY a "b"> ]><svg/>', 'svg'],
    ['page.svg', '<html><svg/></html>', 'xml'],
    ['config.yml', 'a: 1', 'yaml'],
    ['noext', '---\na: 1\n', 'yaml'],
    ['people.csv', 'a', 'csv'],
    ['export.txt', 'a;b;c\n1;2;3\n4;5;6\n', 'csv'],
    ['notes.txt', 'Hello there,\nthis is a note.\nBye', 'text'],
    ['notes.md', 'This mentions %PDF-1.7 in passing.', 'markdown'],
    ['README.md', '# Title\n\nText.', 'markdown'],
    // Front matter and tables would otherwise look like YAML and delimited rows.
    ['post.md', '---\ntitle: Hi\n---\n# Hi\n', 'markdown'],
    ['table.markdown', '| a | b |\n|---|---|\n| 1 | 2 |\n', 'markdown'],
    ['notes.txt', '# Title\n\nText.', 'text'],
    ['empty.txt', '', 'text'],
  ])('%s -> %s', async (name, text, expected) => {
    expect(await kindOf(text, name)).toBe(expected);
  });

  it('finds an SVG root past a long comment', async () => {
    expect(await kindOf(`<?xml version="1.0"?><!--${'x'.repeat(10_000)}--><svg viewBox="0 0 1 1"/>`, 'logo.svg')).toBe('svg');
  });

  it('binary content wins over a text extension', async () => {
    expect(await detectKind(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]), 'fake.csv')).toBe('png');
    expect(await detectKind(new Blob([new Uint8Array([0, 1, 2, 3, 0, 0, 9, 200])]), 'blob.txt')).toBe('unknown');
  });

  it('recognises UTF-16 text by its BOM', async () => {
    expect(await detectKind(new Blob([new Uint8Array([0xff, 0xfe, 0x61, 0x00, 0x3a, 0x00])]), 'a.yaml')).toBe('yaml');
  });
});
