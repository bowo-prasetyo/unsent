import { tm } from '../../i18n/messages';
import { EncryptedPDFError, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString } from 'pdf-lib';
import type { StudioFile } from '../../core/types';

/**
 * Load a PDF without touching its metadata. pdf-lib rewrites Producer and
 * ModDate by default; a tool that promises fidelity must not.
 */
export async function loadPdf(file: StudioFile): Promise<PDFDocument> {
  const bytes = new Uint8Array(await file.blob.arrayBuffer());
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    // pdf-lib parses lazily: a damaged file "loads" and fails later with a
    // cryptic TypeError. Touch the page tree now so the error names the file.
    if (doc.getPageCount() < 1) throw new Error(tm('tools.code.pdfDoc.hasPages', 'it has no pages'));
    return doc;
  } catch (err) {
    if (err instanceof EncryptedPDFError) {
      throw new Error(tm('tools.code.pdfDoc.passwordProtectedRemove', '"{{name}}" is password-protected. Remove the password first, then try again.', { name: file.name }));
    }
    throw new Error(tm('tools.code.pdfDoc.couldReadPdf', '"{{name}}" could not be read as a PDF: {{problem}}', { name: file.name, problem: err instanceof Error ? err.message : String(err) }));
  }
}

export async function createPdf(): Promise<PDFDocument> {
  return PDFDocument.create({ updateMetadata: false });
}

export async function savePdf(doc: PDFDocument, name: string): Promise<StudioFile> {
  const bytes = await doc.save();
  return { name, kind: 'pdf', blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }) };
}

const infoDict = (doc: PDFDocument, create: boolean): PDFDict | undefined => {
  const ref = doc.context.trailerInfo.Info;
  const existing = ref ? doc.context.lookup(ref) : undefined;
  if (existing instanceof PDFDict) return existing;
  if (!create) return undefined;
  const dict = doc.context.obj({});
  doc.context.trailerInfo.Info = doc.context.register(dict);
  return dict;
};

/**
 * Copy the document information dictionary (title, author, dates, and any
 * custom entries) from one document to another, as raw PDF objects.
 *
 * Values are never decoded and re-encoded: PDF 2.0 allows UTF-8 text
 * strings (with a byte-order mark), which pdf-lib's getters misread as
 * PDFDocEncoding, turning "Peter Wyatt" into "ï»¿Peter Wyatt" and failing on
 * dates. Copying the string objects keeps every encoding byte-for-byte.
 */
export function copyInfo(from: PDFDocument, to: PDFDocument): void {
  const source = infoDict(from, false);
  if (!source) return;
  const target = infoDict(to, true)!;
  for (const [key, raw] of source.entries()) {
    const value = raw instanceof PDFRef ? from.context.lookup(raw) : raw;
    // Strings, names, numbers and booleans are context-free and can be shared; anything else is skipped.
    if (value instanceof PDFString || value instanceof PDFHexString || value instanceof PDFName || value instanceof PDFNumber || value instanceof PDFBool) {
      target.set(key, value);
    }
  }
}

/**
 * Decode a PDF text string (§7.9.2.2): UTF-16BE with a BOM, UTF-8 with a BOM
 * (PDF 2.0), otherwise PDFDocEncoding, which matches Latin-1 for the printable
 * characters that appear in practice.
 */
export function decodePdfText(value: PDFString | PDFHexString): string {
  const b = value.asBytes();
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder('utf-8').decode(b.subarray(3));
  return new TextDecoder('latin1').decode(b);
}

/** A document-info entry as text (Title, Author, Producer…), or undefined. */
export function readInfoText(doc: PDFDocument, key: string): string | undefined {
  const raw = infoDict(doc, false)?.get(PDFName.of(key));
  const value = raw instanceof PDFRef ? doc.context.lookup(raw) : raw;
  return value instanceof PDFString || value instanceof PDFHexString ? decodePdfText(value) : undefined;
}

/**
 * Document-level structures that are lost when pages are copied into a new
 * document. We report them instead of silently dropping them.
 */
export function documentLevelFeatures(doc: PDFDocument): string[] {
  const features: string[] = [];
  if (doc.catalog.get(PDFName.of('Outlines'))) features.push(tm('tools.code.pdfDoc.bookmarks', 'bookmarks'));
  if (doc.catalog.get(PDFName.of('AcroForm'))) features.push(tm('tools.code.pdfDoc.formFields', 'form fields'));
  if (doc.catalog.get(PDFName.of('StructTreeRoot'))) features.push(tm('tools.code.pdfDoc.tags', 'accessibility tags'));
  return features;
}

export function warnIfLosingFeatures(doc: PDFDocument, fileName: string, warn: (m: string) => void): void {
  const features = documentLevelFeatures(doc);
  if (features.length) {
    warn(tm('tools.code.pdfDoc.notCarried', '"{{fileName}}" has {{features}}, which are not carried over by this operation yet.', { fileName, features: features.join(', ') }));
  }
}

export const baseName = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
};
