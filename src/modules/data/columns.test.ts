import { describe, expect, it } from 'vitest';
import { createRegistry } from '..';
import { executeInline } from '../../core/executor';
import { defaultParams } from '../../core/params';
import type { FileKind, ParamValues, StudioFile } from '../../core/types';
import { editTable, findColumn, parseColumnList, validateColumnList, type EditOptions } from './columns';
import { readWorkbook, writeWorkbook } from './xlsx';

const OFF: EditOptions = { mode: 'keep', columns: [], trim: false, dropEmpty: false, dedupe: false, key: '' };

describe('column lists', () => {
  it('reads names, renames and quoted names', () => {
    expect(parseColumnList('SKU, Name > Title,Price')).toEqual([
      { from: 'SKU', to: 'SKU' },
      { from: 'Name', to: 'Title' },
      { from: 'Price', to: 'Price' },
    ]);
    expect(parseColumnList('"Size, cm" > size\nColour')).toEqual([
      { from: 'Size, cm', to: 'size' },
      { from: 'Colour', to: 'Colour' },
    ]);
    expect(parseColumnList('"a ""b"""')).toEqual([{ from: 'a "b"', to: 'a "b"' }]);
    expect(parseColumnList('  ')).toEqual([]);
    expect(parseColumnList('a,,b,')).toEqual([
      { from: 'a', to: 'a' },
      { from: 'b', to: 'b' },
    ]);
  });

  it('says what is wrong with a list', () => {
    expect(validateColumnList('Name > ')).toMatch(/name > new name/);
    expect(validateColumnList('a > b > c')).toMatch(/name > new name/);
    expect(validateColumnList('"open')).toMatch(/not closed/);
    expect(validateColumnList('SKU, Name > Title')).toBeNull();
  });

  it('finds columns by name, ignoring case, or by number', () => {
    const header = ['SKU', ' Product name ', 'Price'];
    expect(findColumn(header, 'Product name')).toBe(1);
    expect(findColumn(header, 'price')).toBe(2);
    expect(findColumn(header, '1')).toBe(0);
    expect(findColumn(header, '4')).toBe(-1);
    expect(findColumn(header, 'Stock')).toBe(-1);
  });
});

describe('editing a table', () => {
  const table = [
    ['SKU', 'Name', 'Price', 'Stock'],
    ['A-1', '  Red  mug ', '1.50', '00012'],
    ['', '', '', ''],
    ['B-2', 'Blue mug', '2', '3'],
    ['A-1', 'Red mug (again)', '1.50', '0'],
    ['B-2', 'Blue mug', '2', '3'],
  ];

  it('keeps, orders and renames columns, values untouched', () => {
    const { rows } = editTable(table, { ...OFF, columns: parseColumnList('Price, sku > Code') });
    expect(rows[0]).toEqual(['Price', 'Code']);
    expect(rows[1]).toEqual(['1.50', 'A-1']);
    expect(rows).toHaveLength(6);
  });

  it('keeps a column’s own name unless it is renamed', () => {
    expect(editTable(table, { ...OFF, columns: parseColumnList('sku') }).rows[0]).toEqual(['SKU']);
  });

  it('removes columns', () => {
    const { rows } = editTable(table, { ...OFF, mode: 'remove', columns: parseColumnList('Stock, 2') });
    expect(rows[0]).toEqual(['SKU', 'Price']);
    expect(rows[1]).toEqual(['A-1', '1.50']);
  });

  it('names the columns there are when one is missing', () => {
    expect(() => editTable(table, { ...OFF, columns: parseColumnList('SKU, Colour') })).toThrow('No column called “Colour”. The columns are: “SKU”, “Name”, “Price”, “Stock”.');
  });

  it('trims spaces, and removes empty and duplicate rows', () => {
    const r = editTable(table, { ...OFF, trim: true, dropEmpty: true, dedupe: true });
    expect(r.rows.map((x) => x[1])).toEqual(['Name', 'Red mug', 'Blue mug', 'Red mug (again)']);
    expect(r).toMatchObject({ trimmedCells: 1, emptyRows: 1, duplicateRows: 1 });
  });

  it('finds duplicates by one column, keeping the first, and never by an empty one', () => {
    const r = editTable([...table, ['', 'No SKU', '1', '1'], ['', 'No SKU either', '1', '1']], { ...OFF, dedupe: true, key: 'sku' });
    expect(r.rows.map((x) => x[1])).toEqual(['Name', '  Red  mug ', '', 'Blue mug', 'No SKU', 'No SKU either']);
    expect(r.duplicateRows).toBe(2);
  });

  it('judges duplicates on the columns kept', () => {
    const r = editTable(table, { ...OFF, dedupe: true, columns: parseColumnList('SKU, Price') });
    expect(r.rows).toEqual([['SKU', 'Price'], ['A-1', '1.50'], ['', ''], ['B-2', '2']]);
  });

  it('gives short rows their missing cells', () => {
    expect(editTable([['a', 'b'], ['1']], OFF).rows).toEqual([['a', 'b'], ['1', null]]);
  });
});

describe('data.columns', () => {
  const registry = createRegistry();
  const signal = new AbortController().signal;
  const file = (name: string, kind: FileKind, body: string | Uint8Array): StudioFile => ({ name, kind, blob: new Blob([body as BlobPart]) });
  const run = async (input: StudioFile, params: ParamValues) => {
    const res = await executeInline(registry, 'data.columns', [input], { ...defaultParams(registry.require('data.columns').params), ...params }, signal);
    return { out: res.outputs[0]!, warnings: res.warnings };
  };

  it('edits a CSV, keeping its delimiter, its BOM and every value as written', async () => {
    const csv = '\uFEFFSKU;Name;Price\r\n007;" Mug ";1.50\r\n\r\n008;Cup;2\r\n';
    const { out, warnings } = await run(file('products.csv', 'csv', csv), { columns: 'Name > Title, SKU' });
    expect(out).toMatchObject({ name: 'products.csv', kind: 'csv' });
    // Blob.text() would drop the byte order mark: read the bytes.
    expect(Buffer.from(await out.blob.arrayBuffer()).toString('utf8')).toBe('\uFEFFTitle;SKU\r\nMug;007\r\nCup;008\r\n');
    expect(warnings).toEqual(['Removed extra spaces from 1 cell.', 'Removed 1 empty row.']);
  });

  it('edits the chosen sheet of a workbook', async () => {
    const { bytes } = writeWorkbook([
      { name: 'Notes', rows: [['x']], header: false },
      { name: 'Products', rows: [['SKU', 'Price', 'Stock'], ['A', 1.5, 3], ['A', 1.5, 3]], header: true },
    ]);
    const { out } = await run(file('shop.xlsx', 'xlsx', bytes), { sheet: 'Products', mode: 'remove', columns: 'Stock', dedupe: true });
    const { sheets } = readWorkbook(new Uint8Array(await out.blob.arrayBuffer()));
    expect(sheets.map((s) => s.rows)).toEqual([[['SKU', 'Price'], ['A', 1.5]]]);
  });

  it('refuses a rename when removing columns', () => {
    const def = registry.require('data.columns').params.find((p) => p.key === 'columns')!;
    expect(def.type === 'text' && def.validate!('a > b', { mode: 'remove' })).toMatch(/only be renamed/);
    expect(def.type === 'text' && def.validate!('a > b', { mode: 'keep' })).toBeNull();
  });
});
