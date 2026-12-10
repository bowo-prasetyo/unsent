import { tm, tmn } from '../../i18n/messages';
import { throwIfAborted } from '../../core/executor';
import { makeReport, type ReportRow } from '../../core/report';
import type { ParamValues, RunContext, StudioFile } from '../../core/types';
import { digestBlob } from '../files/digest';
import { decodeImage } from './decode';
import { readImageSize } from './imageInfo';
import { greyGrid, groupDuplicates, perceptualSignature, compare, type Fingerprint, type Match, type Prefer } from './duplicates';

/** The picture is shrunk to at most this many pixels a side before it is averaged into the signature's grid. */
const SAMPLE_SIDE = 256;

async function fingerprint(file: StudioFile, setting: Match, ctx: RunContext): Promise<Fingerprint> {
  const sha256 = await digestBlob('sha256', file.blob, { signal: ctx.signal });
  const base = { sha256, signature: null, colour: [0, 0, 0] as const, flat: false, bytes: file.blob.size };
  if (setting === 'exact') {
    const size = readImageSize(new Uint8Array(await file.blob.slice(0, 256 * 1024).arrayBuffer()));
    return { ...base, width: size?.width ?? 0, height: size?.height ?? 0 };
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await decodeImage(file);
  } catch (err) {
    ctx.warn(tm('tools.code.duplicates.undecodable', 'Some images could not be decoded, so only identical copies of them were looked for: {{problem}}', { problem: err instanceof Error ? err.message : String(err) }));
    return { ...base, width: 0, height: 0 };
  }
  const { width, height } = bitmap;
  const k = Math.min(1, SAMPLE_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * k));
  const h = Math.max(1, Math.round(height * k));
  const canvas = new OffscreenCanvas(w, h);
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  c.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const { grey, colour } = greyGrid(c.getImageData(0, 0, w, h).data, w, h);
  const { signature, flat } = perceptualSignature(grey);
  return { ...base, signature, colour, flat, width, height };
}

/** The report's columns, in order. */
const REPORT_COLUMNS = ['group', 'file', 'keep', 'match', 'width', 'height', 'size'];

const MATCH_TEXT: Record<Match, () => string> = {
  exact: () => tm('tools.code.duplicates.matchExact', 'identical file'),
  same: () => tm('tools.code.duplicates.matchSame', 'same picture'),
  similar: () => tm('tools.code.duplicates.matchSimilar', 'similar'),
};

/**
 * Find photos that are copies of each other. Outputs the photos without the
 * extra copies, only the extra copies, or a report of the groups found.
 */
export async function findDuplicates(inputs: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const setting = String(params.match) as Match;
  const prefer = String(params.prefer) as Prefer;
  const prints: Fingerprint[] = [];
  for (const [i, file] of inputs.entries()) {
    throwIfAborted(ctx.signal);
    prints.push(await fingerprint(file, setting, ctx));
    ctx.progress((i + 1) / inputs.length);
  }
  const groups = groupDuplicates(prints, setting, prefer);
  const extra = new Set(groups.flatMap((g) => g.members.filter((i) => i !== g.keep)));

  if (groups.length === 0) ctx.warn(tm('tools.code.duplicates.none', 'No duplicates were found.'));
  else
    ctx.warn(
      tmn('tools.code.duplicates.found', 'Found {{count}} extra copy, in {{groups}}.', 'Found {{count}} extra copies, in {{groups}}.', extra.size, {
        groups: tmn('tools.code.duplicates.groups', '{{count}} group', '{{count}} groups', groups.length),
      }),
    );

  if (params.output === 'report') {
    const rows: ReportRow[] = [];
    groups.forEach((g, n) => {
      for (const i of g.members) {
        const p = prints[i]!;
        rows.push({
          group: n + 1,
          file: inputs[i]!.name,
          keep: i === g.keep,
          // How this copy matches the one kept; empty for the one kept.
          match: i === g.keep ? '' : MATCH_TEXT[compare(p, prints[g.keep]!) ?? setting](),
          width: p.width || null,
          height: p.height || null,
          size: p.bytes,
        });
      }
    });
    // With nothing found, a CSV still gets its header, so it opens as an empty table.
    if (rows.length === 0 && params.format !== 'json') return [{ name: 'duplicates.csv', kind: 'csv', blob: new Blob([`${REPORT_COLUMNS.join(',')}\r\n`], { type: 'text/csv' }) }];
    return [makeReport(rows, String(params.format), 'duplicates')];
  }
  if (params.output === 'copies') return inputs.filter((_, i) => extra.has(i));
  return inputs.filter((_, i) => !extra.has(i));
}
