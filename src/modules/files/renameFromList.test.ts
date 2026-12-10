import { describe, expect, it } from 'vitest';
import { createRegistry } from '..';
import { executeInline } from '../../core/executor';
import { defaultParams } from '../../core/params';
import type { FileKind, ParamValues, StudioFile } from '../../core/types';
import { writeWorkbook } from '../data/xlsx';
import { chooseColumns, nameKeys, planRenames } from './renameFromList';

describe('matching names', () => {
  it('ignores folders, case and the extension', () => {
    expect(nameKeys('photos/IMG_0412.JPG')).toEqual(['img_0412.jpg', 'img_0412']);
    expect(nameKeys(' IMG_0412 ')).toEqual(['img_0412']);
    expect(nameKeys('C:\\shop\\a.png')).toEqual(['a.png', 'a']);
  });
});

describe('choosing the columns', () => {
  const header = ['SKU', 'Name', 'Photo'];
  const body = [
    ['A-1', 'Red mug', 'IMG_1.jpg'],
    ['B-2', 'Blue mug', 'IMG_2'],
  ];

  it('finds the column with the files’ names, and takes the first other one for the new names', () => {
    expect(chooseColumns(header, body, ['img_1.JPG', 'IMG_2.jpg'], '', '')).toEqual({ from: 2, to: 0 });
  });

  it('takes columns by name or number', () => {
    expect(chooseColumns(header, body, [], 'photo', 'name')).toEqual({ from: 2, to: 1 });
    expect(chooseColumns(header, body, [], '3', '2')).toEqual({ from: 2, to: 1 });
  });

  it('says which columns there are when it can’t find one', () => {
    expect(() => chooseColumns(header, body, ['other.jpg'], '', '')).toThrow('No column of the list holds these files’ names. Its columns are: “SKU”, “Name”, “Photo”.');
    expect(() => chooseColumns(header, body, [], 'File', '')).toThrow('The list has no column “File” (current names).');
    expect(() => chooseColumns(['Photo'], [['IMG_1.jpg']], ['IMG_1.jpg'], '', '')).toThrow(/only one column/);
    expect(() => chooseColumns(header, body, [], 'Photo', '3')).toThrow(/different columns/);
  });
});

describe('planning the new names', () => {
  const body = [
    ['A-1', 'IMG_1.jpg'],
    ['A-1', 'IMG_2.jpg'],
    ['B/2', 'IMG_3'],
    ['', 'IMG_4.jpg'],
    ['A-1.jpg', 'IMG_5.JPG'],
  ];
  const cols = { from: 1, to: 0 };

  it('renames, numbering the photos of one product and keeping extensions', () => {
    const plan = planRenames(['shop/IMG_1.jpg', 'IMG_2.jpg', 'IMG_3.png', 'IMG_4.jpg', 'IMG_5.jpg', 'notes.txt'], body, cols, { keepExtension: true, unmatched: 'keep' });
    // A-1 three times; "/" can't be in a file name; an empty new name keeps the old one.
    expect(plan.names).toEqual(['shop/A-1.jpg', 'A-1.jpg', 'B-2.png', 'IMG_4.jpg', 'A-1-2.jpg', 'notes.txt']);
    expect(plan).toMatchObject({ renamed: 4, notInList: 1, emptyNames: 1 });
  });

  it('numbers past names that are already taken', () => {
    const plan = planRenames(['x.jpg', 'y.jpg', 'A-1-2.jpg'], [['A-1', 'x.jpg'], ['A-1', 'y.jpg']], cols, { keepExtension: true, unmatched: 'keep' });
    expect(plan.names).toEqual(['A-1.jpg', 'A-1-3.jpg', 'A-1-2.jpg']);
  });

  it('can leave out files the list doesn’t name, and leave extensions alone', () => {
    const plan = planRenames(['IMG_1.jpg', 'other.jpg'], body, cols, { keepExtension: false, unmatched: 'skip' });
    expect(plan.names).toEqual(['A-1', null]);
  });

  it('uses the first row for a name listed twice', () => {
    const plan = planRenames(['IMG_1.jpg'], [['first', 'IMG_1.jpg'], ['second', 'IMG_1.jpg']], cols, { keepExtension: true, unmatched: 'keep' });
    expect(plan.names).toEqual(['first.jpg']);
  });
});

describe('file.rename-from-list', () => {
  const registry = createRegistry();
  const signal = new AbortController().signal;
  const file = (name: string, kind: FileKind, body: string | Uint8Array = 'x'): StudioFile => ({ name, kind, blob: new Blob([body as BlobPart]) });
  const run = (inputs: StudioFile[], params: ParamValues = {}) =>
    executeInline(registry, 'file.rename-from-list', inputs, { ...defaultParams(registry.require('file.rename-from-list').params), ...params }, signal);

  it('renames photos from a CSV, leaving the list out, bytes untouched', async () => {
    const photo = file('IMG_0412.JPG', 'jpeg', 'jpeg bytes');
    const list = file('products.csv', 'csv', '\uFEFFsku;name;photo\r\nMUG-RED;Red mug;IMG_0412\r\n');
    const res = await run([photo, list, file('IMG_0500.jpg', 'jpeg')]);
    expect(res.outputs.map((f) => f.name)).toEqual(['MUG-RED.JPG', 'IMG_0500.jpg']);
    expect(await res.outputs[0]!.blob.text()).toBe('jpeg bytes');
    expect(res.warnings).toEqual(['Renamed 1 file, from the columns “photo” and “sku”.', '1 file is not in the list and kept its name.']);
  });

  it('reads an Excel list, numbers in it as written', async () => {
    const { bytes } = writeWorkbook([{ name: 'Sheet1', rows: [['File', 'Code'], ['a.png', 1001], ['b.png', 1002]], header: true }]);
    const res = await run([file('a.png', 'png'), file('b.png', 'png'), file('list.xlsx', 'xlsx', bytes)]);
    expect(res.outputs.map((f) => f.name)).toEqual(['1001.png', '1002.png']);
  });

  it('asks for exactly one list', async () => {
    await expect(run([file('a.png', 'png'), file('b.png', 'png')])).rejects.toThrow(/Add the list too/);
    await expect(run([file('a.png', 'png'), file('1.csv', 'csv', 'a,b\n'), file('2.csv', 'csv', 'a,b\n')])).rejects.toThrow(/only one list/);
  });
});
