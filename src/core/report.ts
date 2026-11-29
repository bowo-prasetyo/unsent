import type { StudioFile } from './types';

/** Scalar values that fit in a report cell. */
export type Cell = string | number | boolean | null;
export type ReportRow = Record<string, Cell>;
export type ReportFormat = 'csv' | 'json';

export const REPORT_FORMAT_PARAM = {
  key: 'format',
  type: 'select',
  label: 'Report format',
  default: 'csv',
  options: [
    { value: 'csv', label: 'CSV (opens in Excel, Sheets)' },
    { value: 'json', label: 'JSON' },
  ],
} as const;

function csvCell(value: Cell): string {
  if (value === null) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180 CSV with a header row; columns in first-seen order. */
export function toCsv(rows: ReportRow[]): string {
  const columns: string[] = [];
  for (const row of rows) for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key);
  const lines = [columns.map(csvCell).join(',')];
  for (const row of rows) lines.push(columns.map((c) => csvCell(row[c] ?? null)).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Turn rows into a downloadable, previewable report file. Reports are
 * ordinary CSV/JSON files, so they can feed the data module's conversions.
 */
export function makeReport(rows: ReportRow[], format: string, baseName: string): StudioFile {
  if (format === 'json') {
    return { name: `${baseName}.json`, kind: 'json', blob: new Blob([`${JSON.stringify(rows, null, 2)}\n`], { type: 'application/json' }) };
  }
  return { name: `${baseName}.csv`, kind: 'csv', blob: new Blob([toCsv(rows)], { type: 'text/csv' }) };
}
