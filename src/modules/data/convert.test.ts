import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createRegistry } from '..';
import { executeInline } from '../../core/executor';
import { defaultParams } from '../../core/params';
import type { FileKind, ParamValues, StudioFile } from '../../core/types';

const registry = createRegistry();
const signal = new AbortController().signal;
const file = (name: string, kind: FileKind, text: string | Uint8Array): StudioFile => ({ name, kind, blob: new Blob([text as BlobPart]) });
const convert = async (input: StudioFile, params: ParamValues) => {
  const res = await executeInline(registry, 'data.convert', [input], { ...defaultParams(registry.require('data.convert').params), ...params }, signal);
  return { out: res.outputs[0]!, text: await res.outputs[0]!.blob.text(), warnings: res.warnings };
};

const CSV = 'id,zip,price,name,active\r\n1,00123,1.50,"Smith, Jo",true\r\n2,90210,3,Ana,false\r\n';

describe('data.convert', () => {
  it('CSV -> JSON types whole columns, keeping zip codes and prices as written', async () => {
    const { out, text } = await convert(file('people.csv', 'csv', CSV), { to: 'json' });
    expect(out).toMatchObject({ name: 'people.json', kind: 'json' });
    expect(JSON.parse(text)).toEqual([
      { id: 1, zip: '00123', price: '1.50', name: 'Smith, Jo', active: true },
      { id: 2, zip: '90210', price: '3', name: 'Ana', active: false },
    ]);
  });

  it('empty cells in typed columns become null', async () => {
    const { text } = await convert(file('e.csv', 'csv', 'n,s\n1,a\n,\n'), { to: 'json' });
    expect(JSON.parse(text)).toEqual([{ n: 1, s: 'a' }, { n: null, s: '' }]);
  });

  it('CSV -> JSON without type detection keeps everything as text', async () => {
    const { text } = await convert(file('p.csv', 'csv', CSV), { to: 'json', detectTypes: false });
    expect(JSON.parse(text)[0].id).toBe('1');
  });

  it('CSV -> JSON -> CSV round-trips', async () => {
    const json = await convert(file('p.csv', 'csv', CSV), { to: 'json' });
    const back = await convert(file('p.json', 'json', json.text), { to: 'csv' });
    expect(back.text).toBe('id,zip,price,name,active\r\n1,00123,1.50,"Smith, Jo",true\r\n2,90210,3,Ana,false\r\n');
  });

  it('auto-detects semicolon and tab delimiters and handles BOMs', async () => {
    const semi = await convert(file('s.csv', 'csv', '﻿a;b\n1;2\n'), { to: 'json' });
    expect(JSON.parse(semi.text)).toEqual([{ a: 1, b: 2 }]);
    const tab = await convert(file('t.tsv', 'csv', 'a\tb\n1\t2\n'), { to: 'json' });
    expect(JSON.parse(tab.text)).toEqual([{ a: 1, b: 2 }]);
  });

  it('decodes UTF-16 input', async () => {
    const text = 'name\nZoë\n';
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes.set([0xff, 0xfe]);
    for (let i = 0; i < text.length; i++) bytes[2 + i * 2] = text.charCodeAt(i);
    const { text: json } = await convert(file('u.csv', 'csv', bytes), { to: 'json' });
    expect(JSON.parse(json)).toEqual([{ name: 'Zoë' }]);
  });

  it('nests dotted columns on request', async () => {
    const { text } = await convert(file('n.csv', 'csv', 'id,address.city,tags.0,tags.1\n1,Oslo,a,b\n'), { to: 'json', nest: true });
    expect(JSON.parse(text)).toEqual([{ id: 1, address: { city: 'Oslo' }, tags: ['a', 'b'] }]);
  });

  it('makes duplicate and blank headers unique', async () => {
    const { text } = await convert(file('d.csv', 'csv', 'a,a,\n1,2,3\n'), { to: 'json' });
    expect(JSON.parse(text)).toEqual([{ a: 1, a_2: 2, column3: 3 }]);
  });

  it('JSON -> CSV flattens nested data and says so', async () => {
    const { text, warnings } = await convert(file('n.json', 'json', JSON.stringify([{ id: 1, address: { city: 'Oslo' } }])), { to: 'csv', delimiter: ';' });
    expect(text).toBe('id;address.city\r\n1;Oslo\r\n');
    expect(warnings).toContain('Nested data was flattened into dotted column names (e.g. "address.city").');
  });

  it('JSON -> CSV can add an Excel BOM', async () => {
    const { out } = await convert(file('x.json', 'json', '[{"a":1}]'), { to: 'csv', excelBom: true });
    // Blob.text() strips a BOM, so check the raw bytes.
    expect([...new Uint8Array(await out.blob.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it('XML -> JSON keeps attributes and finds rows for CSV', async () => {
    const xml = '<?xml version="1.0"?><catalog version="2"><book id="b1"><title>Dune</title><isbn>0441013597</isbn><year>1965</year></book><book id="b2"><title>Emma</title><isbn>0141439580</isbn><year>1815</year></book></catalog>';
    const { text } = await convert(file('c.xml', 'xml', xml), { to: 'json' });
    expect(JSON.parse(text)).toEqual({
      catalog: {
        '@version': 2,
        book: [
          { '@id': 'b1', title: 'Dune', isbn: '0441013597', year: 1965 },
          { '@id': 'b2', title: 'Emma', isbn: '0141439580', year: 1815 },
        ],
      },
    });
    const csv = await convert(file('c.xml', 'xml', xml), { to: 'csv' });
    expect(csv.text).toBe('@id,title,isbn,year\r\nb1,Dune,0441013597,1965\r\nb2,Emma,0141439580,1815\r\n');
    expect(csv.warnings).toContain('Rows were taken from "catalog.book".');
  });

  it('XML -> YAML keeps attributes as @name keys and leading zeros as text', async () => {
    const xml = '<catalog><book id="b1"><isbn>0441013597</isbn><done>true</done></book><book id="b2"><isbn>0141439580</isbn></book></catalog>';
    const { text } = await convert(file('c.xml', 'xml', xml), { to: 'yaml' });
    expect(text).toContain('"@id": b1');
    expect(text).toContain('isbn: "0441013597"');
  });

  it('JSON -> XML produces a valid single-rooted document with attributes', async () => {
    const { text } = await convert(file('a.json', 'json', JSON.stringify([{ '@id': 1, 'full name': 'Ana' }])), { to: 'xml', xmlRoot: 'people' });
    expect(text).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<people>\n  <item id="1">\n    <full_name>Ana</full_name>\n  </item>\n</people>\n');
  });

  it('JSON <-> YAML', async () => {
    const yaml = await convert(file('a.json', 'json', '{"name":"x","list":[1,2],"zip":"00123"}'), { to: 'yaml' });
    expect(yaml.text).toBe('name: x\nlist:\n  - 1\n  - 2\nzip: "00123"\n');
    const json = await convert(file('a.yaml', 'yaml', yaml.text), { to: 'json', indent: 'min' });
    expect(json.text).toBe('{"name":"x","list":[1,2],"zip":"00123"}\n');
  });

  it('combines multi-document YAML into a list', async () => {
    const { text, warnings } = await convert(file('m.yaml', 'yaml', 'a: 1\n---\na: 2\n'), { to: 'json', indent: 'min' });
    expect(text).toBe('[{"a":1},{"a":2}]\n');
    expect(warnings[0]).toMatch(/several documents/);
  });

  it('reformats when converting to the same format', async () => {
    const { out, text } = await convert(file('a.json', 'json', '{"a":[1,2]}'), { to: 'json', indent: '4' });
    expect(out.name).toBe('a.json');
    expect(text).toBe('{\n    "a": [\n        1,\n        2\n    ]\n}\n');
  });

  it.each([
    ['bad.json', 'json', '{"a":', /"bad.json": Invalid JSON/],
    ['bad.xml', 'xml', '<a><b></a>', /"bad.xml": Invalid XML \(line 1\)/],
    ['bad.yaml', 'yaml', 'a: [1, 2', /"bad.yaml": Invalid YAML/],
    ['bad.csv', 'csv', 'a,b\n"1,2\n', /"bad.csv": Invalid CSV/],
  ] as const)('reports %s clearly', async (name, kind, text, error) => {
    await expect(convert(file(name, kind, text), { to: kind === 'json' ? 'yaml' : 'json' })).rejects.toThrow(error);
  });
});

describe('data.convert with Excel', () => {
  const workbook = () => {
    const bytes = new Uint8Array(readFileSync(new URL('./fixtures/people-libreoffice.xlsx', import.meta.url)));
    return file('people.xlsx', 'xlsx', bytes);
  };

  it('Excel -> CSV passes the grid through (blank headers stay blank)', async () => {
    const { out, text, warnings } = await convert(workbook(), { to: 'csv' });
    expect(out).toMatchObject({ name: 'people.csv', kind: 'csv' });
    expect(text.split('\r\n')[0]).toBe('id,name,zip,price,active,joined,start,seen,total,,');
    expect(warnings).toContain('Converted the sheet "People"; this workbook has 3 sheets. Choose one with "Sheet", or use “Excel sheets to CSV” for all of them.');
  });

  it('Excel -> JSON uses the header row as keys', async () => {
    const { text } = await convert(workbook(), { to: 'json', sheet: 'Notes 2024' });
    expect(JSON.parse(text)).toEqual([{ note: 'first line\nsecond line' }]);
  });

  it('JSON -> Excel -> JSON round-trips, flattening nested values', async () => {
    const xlsx = await convert(file('a.json', 'json', JSON.stringify([{ id: 1, zip: '00123', geo: { city: 'Oslo' } }])), { to: 'xlsx' });
    expect(xlsx.out).toMatchObject({ name: 'a.xlsx', kind: 'xlsx' });
    const back = await convert(xlsx.out, { to: 'json', nest: false });
    expect(JSON.parse(back.text)).toEqual([{ id: 1, zip: '00123', 'geo.city': 'Oslo' }]);
  });

  it('reports a broken workbook by name', async () => {
    await expect(convert(file('broken.xlsx', 'xlsx', new Uint8Array([0x50, 0x4b, 3, 4, 0])), { to: 'csv' })).rejects.toThrow(/"broken.xlsx": Not a valid Excel file/);
  });
});
