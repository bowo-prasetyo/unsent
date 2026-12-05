import { tm, tmn } from '../../i18n/messages';
import { unzipSync } from 'fflate';
import { zipFiles, dedupeNames, type ZipLevel } from '../../core/archive';
import { detectKind } from '../../core/detect';
import { throwIfAborted } from '../../core/executor';
import { makeReport, type ReportRow } from '../../core/report';
import type { ParamValues, RunContext, StudioFile } from '../../core/types';
import { isSystemFile, methodName, readZipDirectory, safeEntryPath, type ZipEntry } from './zipReader';

/** Browsers hold extracted files in memory; refuse archives that would expand past this. */
export const MAX_EXTRACTED_BYTES = 2 * 1024 ** 3;
/** Real archives rarely exceed 100:1; zip bombs reach millions. Only checked above 50 MB. */
const MAX_RATIO = 200;

const baseName = (name: string) => name.replace(/\.[^./]*$/, '');

async function readDirectory(file: StudioFile): Promise<{ bytes: Uint8Array; entries: ZipEntry[] }> {
  const bytes = new Uint8Array(await file.blob.arrayBuffer());
  try {
    return { bytes, entries: readZipDirectory(bytes).entries };
  } catch (err) {
    throw new Error(`"${file.name}": ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function create(inputs: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const raw = String(params.fileName).trim();
  const name = raw.toLowerCase().endsWith('.zip') ? raw : `${raw}.zip`;
  // Streams into ctx.output: on disk when the batch spills, else in memory.
  const blob = await zipFiles(inputs, { level: params.level as ZipLevel }, ctx.output ? await ctx.output() : undefined);
  return [{ name, kind: 'zip', blob, lastModified: Date.now() }];
}

export async function extract([input]: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const { bytes, entries } = await readDirectory(input!);
  const files = entries.filter((e) => !e.isDirectory);
  const skipSystem = Boolean(params.skipSystem);

  if (files.some((e) => e.encrypted)) {
    throw new Error(tm('tools.code.archive.passwordProtected', '"{{name}}" contains password-protected files, which cannot be extracted yet.', { name: input!.name }));
  }
  const total = files.reduce((n, e) => n + e.size, 0);
  const compressed = files.reduce((n, e) => n + e.compressedSize, 0);
  if (total > MAX_EXTRACTED_BYTES) {
    throw new Error(tm('tools.code.archive.tooLarge', '"{{name}}" would expand to {{size}} GB, more than this browser can hold.', { name: input!.name, size: Math.round((total / 1024 ** 3) * 10) / 10 }));
  }
  if (total > 50 * 1024 ** 2 && total / Math.max(1, compressed) > MAX_RATIO) {
    throw new Error(tm('tools.code.archive.zipBomb', '"{{name}}" expands {{ratio}}× and looks like a "zip bomb"; it was not extracted.', { name: input!.name, ratio: Math.round(total / compressed) }));
  }

  // Decide what to extract before inflating, so skipped entries cost nothing.
  const wanted = new Map<string, { path: string; entry: ZipEntry }>();
  let unsafe = 0;
  for (const entry of files) {
    const path = safeEntryPath(entry.name);
    if (!path) continue;
    if (path !== entry.name.replace(/\\/g, '/')) unsafe++;
    if (skipSystem && isSystemFile(path)) continue;
    wanted.set(entry.name, { path, entry });
  }
  if (unsafe) ctx.warn(tmn('tools.code.archive.unsafePaths', '{{count}} file path pointed outside the archive folder and was made safe.', '{{count}} file paths pointed outside the archive folder and were made safe.', unsafe));

  throwIfAborted(ctx.signal);
  let contents: Record<string, Uint8Array>;
  try {
    contents = unzipSync(bytes, { filter: (f) => wanted.has(f.name) });
  } catch (err) {
    throw new Error(tm('tools.code.archive.couldExtracted', '"{{name}}" could not be extracted: {{problem}}', { name: input!.name, problem: err instanceof Error ? err.message : String(err) }));
  }

  const flatten = params.folders === 'flatten';
  const items = [...wanted.entries()].filter(([raw]) => contents[raw] !== undefined);
  const names = dedupeNames(items.map(([, { path }]) => (flatten ? path.slice(path.lastIndexOf('/') + 1) : path)));
  const outputs: StudioFile[] = [];
  for (const [i, [raw, { entry }]] of items.entries()) {
    const data = contents[raw]!;
    const blob = new Blob([data as Uint8Array<ArrayBuffer>]);
    const name = names[i]!;
    outputs.push({ name, kind: await detectKind(blob, name), blob, lastModified: entry.modified });
  }
  if (outputs.length === 0) ctx.warn(tm('tools.code.archive.empty', '"{{name}}" has no files to extract.', { name: input!.name }));
  return outputs;
}

export async function inspect([input]: StudioFile[], params: ParamValues): Promise<StudioFile[]> {
  const { entries } = await readDirectory(input!);
  const rows: ReportRow[] = entries.map((e) => ({
    path: e.name,
    type: e.isDirectory ? 'folder' : 'file',
    size: e.size,
    compressed_size: e.compressedSize,
    ratio: e.size ? Math.round((e.compressedSize / e.size) * 1000) / 10 : null,
    method: methodName(e.method),
    modified: new Date(e.modified).toISOString(),
    crc32: e.isDirectory ? null : e.crc32.toString(16).padStart(8, '0'),
    encrypted: e.encrypted,
    unsafe_path: !e.isDirectory && safeEntryPath(e.name) !== e.name.replace(/\\/g, '/'),
  }));
  return [makeReport(rows, String(params.format), `${baseName(input!.name)}-contents`)];
}

