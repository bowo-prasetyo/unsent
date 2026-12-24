import { formatNumber } from '../i18n/locale';
import { tm } from '../i18n/messages';

export function formatBytes(n: number): string {
  if (n < 1024) return tm('format.bytes', '{{n}} B', { n });
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${formatNumber(v < 10 ? Math.round(v * 10) / 10 : Math.round(v), { minimumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`;
}

export const kindLabel = (kind: string): string =>
  kind === 'unknown'
    ? tm('format.file', 'File')
    : kind === 'dynamic'
      ? tm('format.anyType', 'Any type')
      : kind === 'text'
        ? tm('format.text', 'Text')
        : kind === 'xlsx'
          ? 'Excel'
          : kind === 'markdown'
            ? 'Markdown'
            : kind.toUpperCase();

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
