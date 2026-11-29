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
  xml: ['xml', 'svg', 'xhtml', 'rss', 'atom', 'gpx', 'kml', 'xsd', 'xsl', 'xslt', 'plist', 'txt'],
  yaml: ['yaml', 'yml', 'txt'],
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
  if (mismatches) ctx.warn(`${mismatches} file(s) have an extension that does not match their content (see extension_matches_content).`);
  if (gps) ctx.warn(`${gps} photo(s) contain GPS location. Use Compress or Convert with "Metadata: Remove" before sharing them.`);
  return [makeReport(rows, String(params.format), inputs.length === 1 ? `${inputs[0]!.name.replace(/\.[^./]*$/, '')}-info` : 'file-info')];
}
