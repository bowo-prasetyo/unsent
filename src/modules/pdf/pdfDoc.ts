import { EncryptedPDFError, PDFDocument, PDFName } from 'pdf-lib';
import type { StudioFile } from '../../core/types';

/**
 * Load a PDF without touching its metadata. pdf-lib rewrites Producer and
 * ModDate by default; a file studio that promises fidelity must not.
 */
export async function loadPdf(file: StudioFile): Promise<PDFDocument> {
  const bytes = new Uint8Array(await file.blob.arrayBuffer());
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    // pdf-lib parses lazily: a damaged file "loads" and fails later with a
    // cryptic TypeError. Touch the page tree now so the error names the file.
    if (doc.getPageCount() < 1) throw new Error('it has no pages');
    return doc;
  } catch (err) {
    if (err instanceof EncryptedPDFError) {
      throw new Error(`"${file.name}" is password-protected. Remove the password first, then try again.`);
    }
    throw new Error(`"${file.name}" could not be read as a PDF: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function createPdf(): Promise<PDFDocument> {
  return PDFDocument.create({ updateMetadata: false });
}

export async function savePdf(doc: PDFDocument, name: string): Promise<StudioFile> {
  const bytes = await doc.save();
  return { name, kind: 'pdf', blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }) };
}

/** Copy the document information dictionary (title, author, dates...) from one document to another. */
export function copyInfo(from: PDFDocument, to: PDFDocument): void {
  const title = from.getTitle();
  const author = from.getAuthor();
  const subject = from.getSubject();
  const keywords = from.getKeywords();
  const creator = from.getCreator();
  const producer = from.getProducer();
  const created = from.getCreationDate();
  const modified = from.getModificationDate();
  if (title !== undefined) to.setTitle(title);
  if (author !== undefined) to.setAuthor(author);
  if (subject !== undefined) to.setSubject(subject);
  // setKeywords joins with spaces; pass the original string whole so it round-trips exactly.
  if (keywords !== undefined) to.setKeywords([keywords]);
  if (creator !== undefined) to.setCreator(creator);
  if (producer !== undefined) to.setProducer(producer);
  if (created !== undefined) to.setCreationDate(created);
  if (modified !== undefined) to.setModificationDate(modified);
}

/**
 * Document-level structures that are lost when pages are copied into a new
 * document. We report them instead of silently dropping them.
 */
export function documentLevelFeatures(doc: PDFDocument): string[] {
  const features: string[] = [];
  if (doc.catalog.get(PDFName.of('Outlines'))) features.push('bookmarks');
  if (doc.catalog.get(PDFName.of('AcroForm'))) features.push('form fields');
  if (doc.catalog.get(PDFName.of('StructTreeRoot'))) features.push('accessibility tags');
  return features;
}

export function warnIfLosingFeatures(doc: PDFDocument, fileName: string, warn: (m: string) => void): void {
  const features = documentLevelFeatures(doc);
  if (features.length) {
    warn(`"${fileName}" has ${features.join(', ')}, which are not carried over by this operation yet.`);
  }
}

export const baseName = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
};
