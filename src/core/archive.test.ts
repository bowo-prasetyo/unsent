import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { dedupeNames, zipFiles } from './archive';
import { textFile } from './testing';

describe('archive', () => {
  it('dedupes names case-insensitively', () => {
    expect(dedupeNames(['a.png', 'A.png', 'a.png', 'a (2).png', 'b'])).toEqual(['a.png', 'A (2).png', 'a (3).png', 'a (2) (2).png', 'b']);
  });

  it('zips files with unique names', async () => {
    const blob = await zipFiles([textFile('x.txt', 'one'), textFile('x.txt', 'two')]);
    const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(entries)).toEqual(['x.txt', 'x (2).txt']);
    expect(strFromU8(entries['x (2).txt']!)).toBe('two');
  });
});
