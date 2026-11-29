import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { detectKind } from '../../core/detect';
import { classifyFormat, columnName, parseRef, pickSheet, readWorkbook, serialToIso, sheetNames, writeWorkbook, type Cell } from './xlsx';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

describe('cell references', () => {
  it.each([
    [0, 'A'],
    [25, 'Z'],
    [26, 'AA'],
    [701, 'ZZ'],
    [702, 'AAA'],
    [16383, 'XFD'],
  ])('%i <-> %s', (i, name) => {
    expect(columnName(i)).toBe(name);
    expect(parseRef(`${name}7`)).toEqual({ col: i, row: 6 });
  });
});

describe('number formats and dates', () => {
  it.each([
    ['yyyy-mm-dd', { date: true, time: false }],
    ['dd/mm/yyyy', { date: true, time: false }],
    ['h:mm AM/PM', { date: false, time: true }],
    ['[h]:mm:ss', { date: false, time: true }],
    ['yyyy-mm-dd hh:mm:ss', { date: true, time: true }],
    ['mmm', { date: true, time: false }],
    ['[$-409]d-mmm-yy;@', { date: true, time: false }],
    ['0.00', null],
    ['#,##0 "days"', null],
    ['[Red]0.00', null],
    ['General', null],
  ])('%s', (code, expected) => {
    expect(classifyFormat(code)).toEqual(expected);
  });

  it('converts serials, including the 1900 leap-year bug and the 1904 system', () => {
    const date = { date: true, time: false };
    expect(serialToIso(45352, date, false)).toBe('2024-03-01');
    expect(serialToIso(1, date, false)).toBe('1900-01-01');
    expect(serialToIso(61, date, false)).toBe('1900-03-01');
    expect(serialToIso(43890, date, true)).toBe('2024-03-01');
    expect(serialToIso(0.5729166666666666, { date: false, time: true }, false)).toBe('13:45:00');
    expect(serialToIso(45352.5729166667, { date: true, time: true }, false)).toBe('2024-03-01T13:45:00');
  });
});

describe('reading real workbooks', () => {
  // Same content from two independent producers; LibreOffice also stores formula results.
  it.each([
    ['people-openpyxl.xlsx', null],
    ['people-libreoffice.xlsx', [3, 0.6]],
  ] as const)('%s', (file, totals) => {
    const { sheets, warnings } = readWorkbook(fixture(file));
    expect(sheets.map((s) => [s.name, s.hidden])).toEqual([
      ['People', false],
      ['Notes 2024', false],
      ['Secret', true],
    ]);
    const rows = sheets[0]!.rows;
    expect(rows[0]).toEqual(['id', 'name', 'zip', 'price', 'active', 'joined', 'start', 'seen', 'total', null, null]);
    expect(rows[1]!.slice(0, 8)).toEqual([1, 'Ana', '00123', 1.5, true, '2024-03-01', '09:30:00', '2024-03-01T13:45:00']);
    // 0.1 + 0.2 is stored as 0.30000000000000004; Excel shows (and means) 0.3.
    expect(rows[2]!.slice(0, 8)).toEqual([2, '  Bo  ', '90210', 0.3, false, '1999-12-31', '17:00:00', '2000-01-01T00:00:01']);
    expect(rows[3]!.every((c) => c === null)).toBe(true);
    expect(rows[4]).toEqual(['gap above', null, null, null, null, null, null, null, null, null, 'far column']);
    expect(rows[5]!.slice(0, 3)).toEqual([null, 'Zoë & <co>', '#N/A']);
    if (totals) {
      expect([rows[1]![8], rows[2]![8]]).toEqual(totals);
      // LibreOffice turned the text "#N/A" into a real error cell when re-saving; we keep it as text and say so.
      expect(warnings).toEqual(['1 cell(s) contain Excel errors such as #N/A or #DIV/0!; they are kept as text.']);
    } else {
      expect([rows[1]![8], rows[2]![8]]).toEqual([null, null]);
      expect(warnings[0]).toMatch(/2 formula cell\(s\) had no saved result/);
    }
    expect(sheets[1]!.rows).toEqual([['note'], ['first line\nsecond line']]);
  });

  it('honours the 1904 date system', () => {
    expect(readWorkbook(fixture('dates-1904-openpyxl.xlsx')).sheets[0]!.rows).toEqual([['when'], ['2024-03-01']]);
  });

  it('detects workbooks by content, whatever the name', async () => {
    expect(await detectKind(new Blob([fixture('people-libreoffice.xlsx')]), 'report.zip')).toBe('xlsx');
    expect(await detectKind(new Blob([zipSync({ 'a.txt': strToU8('x') })]), 'fake.xlsx')).toBe('zip');
  });

  it('picks sheets by name or number, defaulting to the first visible one', () => {
    const { sheets } = readWorkbook(fixture('people-openpyxl.xlsx'));
    expect(pickSheet(sheets, '').name).toBe('People');
    expect(pickSheet(sheets, '2').name).toBe('Notes 2024');
    expect(pickSheet(sheets, 'secret').name).toBe('Secret');
    expect(() => pickSheet(sheets, 'Nope')).toThrow(/No sheet named "Nope". Sheets: People, Notes 2024, Secret/);
  });

  it('rejects non-workbooks, DTDs and encrypted parts', () => {
    expect(() => readWorkbook(zipSync({ 'a.txt': strToU8('x') }))).toThrow(/no workbook part/);
    expect(() => readWorkbook(new Uint8Array(10))).toThrow(/Not a valid Excel file/);
    const evil = zipSync({
      '_rels/.rels': strToU8('<Relationships/>'),
      'xl/workbook.xml': strToU8('<!DOCTYPE x [<!ENTITY a "aaaaaaaa">]><workbook><sheets/></workbook>'),
    });
    expect(() => readWorkbook(evil)).toThrow(/document type declaration/);
  });
});

describe('writing workbooks', () => {
  const rows: Cell[][] = [
    ['id', 'zip', 'price', 'ok', 'note', 'formula-like'],
    [1, '00123', 1.5, true, ' padded ', '=HYPERLINK("http://x")'],
    [2, '90210', null, false, 'line1\nline2 & <tag>', '+1'],
  ];

  it('round-trips values exactly through our reader', () => {
    const { bytes, warnings } = writeWorkbook([{ name: 'Data', rows, header: true }]);
    expect(warnings).toEqual([]);
    const back = readWorkbook(bytes);
    expect(back.sheets[0]!.name).toBe('Data');
    expect(back.sheets[0]!.rows).toEqual(rows);
  });

  it('fixes sheet names to Excel’s rules', () => {
    expect(sheetNames(['a/b', 'A/B', '', 'x'.repeat(40), "'quoted'", 'History'])).toEqual([
      'a_b',
      'A_B (2)',
      'Sheet3',
      'x'.repeat(31),
      'quoted',
      'History_',
    ]);
  });

  it('cleans control characters and enforces the cell length limit, with warnings', () => {
    const { bytes, warnings } = writeWorkbook([{ name: 'S', rows: [['a\u0001b', 'x'.repeat(40_000)]], header: false }]);
    expect(readWorkbook(bytes).sheets[0]!.rows[0]![0]).toBe('ab');
    expect((readWorkbook(bytes).sheets[0]!.rows[0]![1] as string).length).toBe(32_767);
    expect(warnings).toHaveLength(2);
  });

  // Independent check: the file must open in openpyxl with the same values and header styling.
  // Probe exactly the way the check runs (-I: isolated mode, which ignores user site-packages),
  // so the two can never disagree. REQUIRE_OPENPYXL=1 (set by the CI workflow, which installs
  // openpyxl) makes the check mandatory; elsewhere, including the deploy workflow, it is skipped
  // when openpyxl is missing.
  const PY_ARGS = ['-I'];
  const python = (() => {
    try {
      execFileSync('python3', [...PY_ARGS, '-c', 'import openpyxl'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();
  it('has openpyxl available when the cross-check is required', () => {
    if (process.env.REQUIRE_OPENPYXL === '1') expect(python, 'openpyxl must be importable with python3 -I').toBe(true);
  });
  it.skipIf(!python)('opens in openpyxl with identical values, bold frozen header and filter', () => {
    const { bytes } = writeWorkbook([
      { name: 'Data', rows, header: true },
      { name: 'Second', rows: [[1, 2]], header: false },
    ]);
    const dir = mkdtempSync(join(tmpdir(), 'xlsx-'));
    const path = join(dir, 'out.xlsx');
    writeFileSync(path, bytes);
    const script = `
import json, sys, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
ws = wb['Data']
print(json.dumps({
  'sheets': wb.sheetnames,
  'rows': [list(r) for r in ws.iter_rows(values_only=True)],
  'bold': ws['A1'].font.b, 'boldBody': bool(ws['A2'].font.b),
  'freeze': ws.freeze_panes, 'filter': ws.auto_filter.ref,
  'types': [ws['B2'].data_type, ws['F2'].data_type, ws['A2'].data_type],
}))`;
    const out = JSON.parse(execFileSync('python3', [...PY_ARGS, '-c', script, path], { encoding: 'utf8' }));
    expect(out.sheets).toEqual(['Data', 'Second']);
    expect(out.rows).toEqual(rows);
    expect(out.bold).toBe(true);
    expect(out.boldBody).toBe(false);
    expect(out.freeze).toBe('A2');
    expect(out.filter).toBe('A1:F3');
    // "00123" and "=HYPERLINK(...)" are text ("s"), not numbers or formulas.
    expect(out.types).toEqual(['s', 's', 'n']);
  });
});
