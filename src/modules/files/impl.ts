import { tm, tmn } from '../../i18n/messages';
import { dedupeNames } from '../../core/archive';
import { mimeFor } from '../../core/detect';
import { throwIfAborted } from '../../core/executor';
import { makeReport, type ReportRow } from '../../core/report';
import type { FileKind, ParamValues, RunContext, StudioFile } from '../../core/types';
import { readImageSize } from '../image/imageInfo';
import { readExifSummary, readSegments, isExif } from '../image/jpegMetadata';
import { ALGORITHMS, digestBlob, type Algorithm } from './digest';
import { renameOne, type RenameOptions } from './renamePattern';

export async function rename(inputs: StudioFile[], params: ParamValues): Promise<StudioFile[]> {
  const opts: RenameOptions = {
    pattern: String(params.pattern),
    find: String(params.find),
    replace: String(params.replace),
    regex: Boolean(params.regex),
    caseMode: params.caseMode as RenameOptions['caseMode'],
    start: Number(params.start),
  };
  const names = dedupeNames(inputs.map((f, i) => renameOne(f, i, opts)));
  // Same bytes, new name: nothing is re-encoded or copied.
  return inputs.map((f, i) => ({ ...f, name: names[i]! }));
}

export async function hash(inputs: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const algorithm = params.algorithm as Algorithm;
  const def = ALGORITHMS.find((a) => a.value === algorithm)!;
  const expected = String(params.expected).trim().toLowerCase();
  const results: { name: string; hash: string; size: number }[] = [];
  // Progress is by bytes across all files, so one huge file still shows movement.
  const totalBytes = inputs.reduce((n, f) => n + f.blob.size, 0) || 1;
  let doneBytes = 0;
  for (const file of inputs) {
    throwIfAborted(ctx.signal);
    const hash = await digestBlob(algorithm, file.blob, {
      signal: ctx.signal,
      onBytes: (b) => ctx.progress((doneBytes + b) / totalBytes),
    });
    doneBytes += file.blob.size;
    results.push({ name: file.name, hash, size: file.blob.size });
  }
  if (params.format === 'sums') {
    // Same layout as sha256sum/md5sum, so `sha256sum -c SHA256SUMS.txt` verifies it.
    const text = results.map((r) => `${r.hash}  ${r.name}`).join('\n') + '\n';
    return [{ name: `${def.sumsName}.txt`, kind: 'text', blob: new Blob([text], { type: 'text/plain' }) }];
  }
  const rows: ReportRow[] = results.map((r) => ({
    file: r.name,
    size: r.size,
    algorithm: def.label.split(' ')[0]!,
    hash: r.hash,
    ...(expected ? { matches_expected: r.hash === expected } : {}),
  }));
  return [makeReport(rows, String(params.format), 'checksums')];
}

/** Extensions that legitimately hold each kind (ZIP covers Office, EPUB, JAR...). */
const EXTENSIONS: Partial<Record<FileKind, string[]>> = {
  pdf: ['pdf'],
  png: ['png', 'apng'],
  jpeg: ['jpg', 'jpeg', 'jpe', 'jfif'],
  webp: ['webp'],
  gif: ['gif'],
  bmp: ['bmp', 'dib'],
  avif: ['avif'],
  xlsx: ['xlsx', 'xlsm'],
  zip: ['zip', 'docx', 'pptx', 'odt', 'ods', 'odp', 'epub', 'jar', 'apk', 'xpi', 'kmz', 'cbz', 'ipa', 'whl', 'nupkg', 'vsix'],
  csv: ['csv', 'tsv', 'tab', 'psv', 'txt'],
  json: ['json', 'geojson', 'jsonc', 'har', 'webmanifest', 'map', 'txt'],
  svg: ['svg'],
  mp4: ['mp4', 'm4v'],
  mov: ['mov', 'qt'],
  m4a: ['m4a', 'm4b', 'mp4', 'aac'],
  mp3: ['mp3'],
  wav: ['wav', 'wave'],
  xml: ['xml', 'svg', 'xhtml', 'rss', 'atom', 'gpx', 'kml', 'xsd', 'xsl', 'xslt', 'plist', 'txt'],
  yaml: ['yaml', 'yml', 'txt'],
  markdown: ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdwn'],
};

function extensionMatches(name: string, kind: FileKind): boolean | null {
  const expected = EXTENSIONS[kind];
  if (!expected) return null;
  const dot = name.lastIndexOf('.');
  const ext = dot > name.lastIndexOf('/') + 1 ? name.slice(dot + 1).toLowerCase() : '';
  return expected.includes(ext);
}

async function details(file: StudioFile): Promise<ReportRow> {
  const head = async (n: number) => new Uint8Array(await file.blob.slice(0, n).arrayBuffer());
  switch (file.kind) {
    case 'png':
    case 'gif':
    case 'bmp':
    case 'webp':
    case 'avif':
    case 'jpeg': {
      const bytes = file.kind === 'jpeg' ? new Uint8Array(await file.blob.arrayBuffer()) : await head(4096);
      const size = readImageSize(bytes);
      const row: ReportRow = { width: size?.width ?? null, height: size?.height ?? null };
      if (file.kind === 'jpeg') {
        const exif = readSegments(bytes).find(isExif);
        const s = exif ? readExifSummary(exif.bytes) : undefined;
        Object.assign(row, {
          camera: [s?.make, s?.model].filter(Boolean).join(' ') || null,
          taken: s?.taken ?? null,
          orientation: s?.orientation ?? null,
          gps_location: s ? s.hasGps : false,
        });
      }
      return row;
    }
    case 'heic': {
      // iPhone photos: size, camera, date and GPS from the photo's EXIF item; orientation from the
      // HEIF rotation ('irot'/'imir'), which is what viewers apply (the EXIF tag in HEIC is informational).
      const bytes = new Uint8Array(await file.blob.arrayBuffer());
      const size = readImageSize(bytes);
      const row: ReportRow = { width: size?.width ?? null, height: size?.height ?? null, camera: null, taken: null, orientation: null, gps_location: false };
      try {
        const { heifExif, parseHeif } = await import('../image/heif');
        const tiff = heifExif(bytes);
        if (tiff) {
          // Read it as a JPEG EXIF segment: marker, length, "Exif\0\0", then the TIFF data.
          const app1 = new Uint8Array(10 + tiff.length);
          app1.set([0xff, 0xe1, 0, 0, 0x45, 0x78, 0x69, 0x66, 0, 0]);
          app1.set(tiff, 10);
          const s = readExifSummary(app1);
          Object.assign(row, { camera: [s.make, s.model].filter(Boolean).join(' ') || null, taken: s.taken ?? null, gps_location: s.hasGps });
        }
        const heif = parseHeif(bytes);
        const props = heif.items.get(heif.primary)?.properties ?? [];
        row.orientation = exifOrientation(props);
        const colr = props.find((p) => p.type === 'colr');
        if (colr) {
          const { profileFromColr } = await import('../image/colour');
          const profile = profileFromColr(colr.type === 'colr' ? colr : {});
          row.colour_profile = profile?.description ?? (colr.type === 'colr' && colr.icc ? 'ICC profile' : null);
        }
      } catch (err) {
        row.error = `Could not read HEIC structure: ${err instanceof Error ? err.message : String(err)}`;
      }
      return row;
    }
    case 'svg': {
      // Its size in CSS pixels (what it is drawn at by default), and what it holds that is never run or loaded here.
      const { decodeSvg, svgHasExternalReferences, svgHasScripts, svgSize } = await import('../image/svg');
      const text = decodeSvg(new Uint8Array(await file.blob.arrayBuffer()));
      const size = svgSize(text);
      const round = (n: number | undefined) => (n === undefined ? null : Math.round(n * 100) / 100);
      return {
        width: size?.assumed ? null : round(size?.width),
        height: size?.assumed ? null : round(size?.height),
        scripts: svgHasScripts(text),
        external_files: svgHasExternalReferences(text),
      };
    }
    case 'mp4':
    case 'mov': {
      // Read from the file's index (nothing is decoded): length, picture, and the formats of picture and sound.
      const { ALL_FORMATS, BlobSource, Input } = await import('mediabunny');
      const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file.blob) });
      try {
        const video = await input.getPrimaryVideoTrack();
        const audio = await input.getPrimaryAudioTrack();
        return {
          width: video ? await video.getDisplayWidth() : null,
          height: video ? await video.getDisplayHeight() : null,
          duration_seconds: Math.round((await input.computeDuration()) * 1000) / 1000,
          video_codec: video ? ((await video.getCodec()) ?? null) : null,
          audio_codec: audio ? ((await audio.getCodec()) ?? null) : null,
          rotation: video ? await video.getRotation() : null,
        };
      } catch {
        return { width: null, height: null, error: tm('tools.code.filesImpl.videoUnreadable', 'Could not read the video’s structure') };
      } finally {
        input.dispose();
      }
    }
    case 'm4a':
    case 'mp3':
    case 'wav': {
      const { ALL_FORMATS, BlobSource, Input } = await import('mediabunny');
      const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file.blob) });
      try {
        const audio = await input.getPrimaryAudioTrack();
        return {
          duration_seconds: Math.round((await input.computeDuration()) * 1000) / 1000,
          audio_codec: audio ? ((await audio.getCodec()) ?? null) : null,
          sample_rate: audio ? await audio.getSampleRate() : null,
          channels: audio ? await audio.getNumberOfChannels() : null,
        };
      } catch {
        return { duration_seconds: null, error: tm('tools.code.filesImpl.audioUnreadable', 'Could not read the audio file’s structure') };
      } finally {
        input.dispose();
      }
    }
    case 'pdf': {
      const { PDFDocument } = await import('pdf-lib');
      const { readInfoText } = await import('../pdf/pdfDoc');
      try {
        const doc = await PDFDocument.load(new Uint8Array(await file.blob.arrayBuffer()), { updateMetadata: false, ignoreEncryption: true });
        return {
          pages: doc.getPageCount(),
          // Decoded here rather than with pdf-lib's getters, which misread PDF 2.0 UTF-8 strings.
          title: readInfoText(doc, 'Title') ?? null,
          author: readInfoText(doc, 'Author') ?? null,
          producer: readInfoText(doc, 'Producer') ?? null,
          encrypted: doc.isEncrypted,
        };
      } catch {
        return { pages: null, error: 'Could not read PDF structure' };
      }
    }
    case 'zip': {
      const { readZipDirectory } = await import('../archive/zipReader');
      try {
        const entries = readZipDirectory(new Uint8Array(await file.blob.arrayBuffer())).entries.filter((e) => !e.isDirectory);
        return { entries: entries.length, uncompressed_size: entries.reduce((n, e) => n + e.size, 0), encrypted: entries.some((e) => e.encrypted) };
      } catch (err) {
        return { entries: null, error: err instanceof Error ? err.message : String(err) };
      }
    }
    case 'xlsx': {
      const { readWorkbook } = await import('../data/xlsx');
      try {
        const { sheets } = readWorkbook(new Uint8Array(await file.blob.arrayBuffer()));
        return {
          sheets: sheets.length,
          sheet_names: sheets.map((s) => (s.hidden ? `${s.name} (hidden)` : s.name)).join('; '),
          rows: sheets.reduce((n, s) => n + s.rows.length, 0),
        };
      } catch (err) {
        return { sheets: null, error: err instanceof Error ? err.message : String(err) };
      }
    }
    case 'csv':
    case 'json':
    case 'xml':
    case 'yaml':
    case 'markdown':
    case 'text': {
      const bytes = new Uint8Array(await file.blob.arrayBuffer());
      const encoding =
        bytes[0] === 0xff && bytes[1] === 0xfe ? 'UTF-16LE' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'UTF-16BE' : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 'UTF-8 (BOM)' : 'UTF-8';
      let lines = 0;
      for (const b of bytes) if (b === 0x0a) lines++;
      if (bytes.length && bytes[bytes.length - 1] !== 0x0a) lines++;
      return { encoding, lines: encoding.startsWith('UTF-16') ? null : lines, line_endings: lineEndings(bytes) };
    }
    default:
      return {};
  }
}

function lineEndings(bytes: Uint8Array): string | null {
  let crlf = 0;
  let lf = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x0a) (i > 0 && bytes[i - 1] === 0x0d ? crlf++ : lf++);
  }
  if (!crlf && !lf) return null;
  return crlf && lf ? 'mixed' : crlf ? 'CRLF (Windows)' : 'LF (Unix/macOS)';
}

export async function info(inputs: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const rows: ReportRow[] = [];
  let mismatches = 0;
  let gps = 0;
  for (const [i, file] of inputs.entries()) {
    throwIfAborted(ctx.signal);
    const matches = extensionMatches(file.name, file.kind);
    if (matches === false) mismatches++;
    const extra = await details(file);
    if (extra.gps_location === true) gps++;
    rows.push({
      file: file.name,
      type: file.kind === 'unknown' ? 'other' : file.kind,
      mime: file.kind === 'unknown' ? null : mimeFor(file.kind),
      extension_matches_content: matches,
      size: file.blob.size,
      modified: file.lastModified !== undefined ? new Date(file.lastModified).toISOString() : null,
      ...extra,
    });
    ctx.progress((i + 1) / inputs.length);
  }
  if (mismatches) ctx.warn(tmn('tools.code.filesImpl.extensionMismatch', '{{count}} file has an extension that does not match its content (see extension_matches_content).', '{{count}} files have an extension that does not match their content (see extension_matches_content).', mismatches));
  if (gps) ctx.warn(tmn('tools.code.filesImpl.gps', '{{count}} photo contains GPS location. Use Compress or Convert with "Metadata: Remove" before sharing it.', '{{count}} photos contain GPS location. Use Compress or Convert with "Metadata: Remove" before sharing them.', gps));
  return [makeReport(rows, String(params.format), inputs.length === 1 ? `${inputs[0]!.name.replace(/\.[^./]*$/, '')}-info` : 'file-info')];
}

/**
 * The EXIF orientation (1-8) that matches a HEIF image's rotation and
 * mirroring, so File info reports HEIC photos the way it reports JPEGs.
 * 'irot' turns anti-clockwise; 'imir' axis 0 flips top to bottom (as libheif reads it).
 */
function exifOrientation(props: { type: string; quarterTurns?: number; axis?: number }[]): number {
  // The image is shown as: flip left to right (when mirrored), then turn `turns` quarter turns anti-clockwise.
  // Each property applies after the ones before it. A flip after a turn equals the flip first, then the
  // opposite turn; a top-to-bottom flip is a left-to-right flip and a half turn.
  let turns = 0;
  let mirrored = false;
  for (const p of props) {
    if (p.type === 'irot') turns = (turns + (p.quarterTurns ?? 0)) & 3;
    else if (p.type === 'imir') {
      turns = ((p.axis === 0 ? 2 : 0) - turns) & 3;
      mirrored = !mirrored;
    }
  }
  // EXIF: 1 none, 8 90° anti-clockwise, 3 180°, 6 90° clockwise; mirrored: 2 (flip), 5 (transpose),
  // 4 (top to bottom), 7 (transverse).
  return mirrored ? [2, 5, 4, 7][turns]! : [1, 8, 3, 6][turns]!;
}

/** The rows of a list, as text: a CSV, or the first visible sheet of a workbook. */
async function readList(file: StudioFile): Promise<string[][]> {
  if (file.kind === 'xlsx') {
    const { readWorkbook, pickSheet } = await import('../data/xlsx');
    const { sheets } = readWorkbook(new Uint8Array(await file.blob.arrayBuffer()));
    return pickSheet(sheets, '').rows.map((r) => r.map((c) => (c === null ? '' : String(c))));
  }
  const [{ default: Papa }, { decodeText }] = await Promise.all([import('papaparse'), import('../../core/detect')]);
  const text = decodeText(new Uint8Array(await file.blob.arrayBuffer())).replace(/^\uFEFF/, '');
  return Papa.parse<string[]>(text, { skipEmptyLines: 'greedy', delimiter: '' }).data;
}

/** Rename files from a list: a CSV or Excel file among the inputs, with their current and new names. */
export async function renameFromList(inputs: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const { chooseColumns, planRenames } = await import('./renameFromList');
  const lists = inputs.filter((f) => f.kind === 'csv' || f.kind === 'xlsx');
  if (lists.length === 0) throw new Error(tm('tools.code.renameList.noList', 'Add the list too: a CSV or Excel file with the files’ current names and their new names.'));
  if (lists.length > 1) throw new Error(tm('tools.code.renameList.manyLists', 'Add only one list (CSV or Excel file); these are lists: {{names}}.', { names: lists.map((f) => `“${f.name}”`).join(', ') }));
  const list = lists[0]!;
  const files = inputs.filter((f) => f !== list);
  let rows: string[][];
  try {
    rows = await readList(list);
  } catch (err) {
    throw new Error(`"${list.name}": ${err instanceof Error ? err.message : String(err)}`);
  }
  const [header = [], ...body] = rows;
  const columns = chooseColumns(header, body, files.map((f) => f.name), String(params.from), String(params.to));
  const plan = planRenames(files.map((f) => f.name), body, columns, {
    keepExtension: Boolean(params.keepExtension),
    unmatched: params.unmatched === 'skip' ? 'skip' : 'keep',
  });
  ctx.warn(
    tmn('tools.code.renameList.renamed', 'Renamed {{count}} file, from the columns “{{from}}” and “{{to}}”.', 'Renamed {{count}} files, from the columns “{{from}}” and “{{to}}”.', plan.renamed, {
      from: header[columns.from] ?? '',
      to: header[columns.to] ?? '',
    }),
  );
  if (plan.notInList)
    ctx.warn(
      params.unmatched === 'skip'
        ? tmn('tools.code.renameList.leftOut', '{{count}} file is not in the list and was left out.', '{{count}} files are not in the list and were left out.', plan.notInList)
        : tmn('tools.code.renameList.kept', '{{count}} file is not in the list and kept its name.', '{{count}} files are not in the list and kept their names.', plan.notInList),
    );
  if (plan.emptyNames) ctx.warn(tmn('tools.code.renameList.emptyNames', '{{count}} file has an empty new name in the list and kept its name.', '{{count}} files have an empty new name in the list and kept their names.', plan.emptyNames));
  // Same bytes, new names: nothing is copied or re-encoded.
  return files.flatMap((f, i) => (plan.names[i] === null ? [] : [{ ...f, name: plan.names[i]! }]));
}
