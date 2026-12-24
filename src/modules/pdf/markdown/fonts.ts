import fontkit from '@pdf-lib/fontkit';
import type { PDFDocument, PDFFont } from 'pdf-lib';
import { padGlyphs } from './ttf';
import { FONT_FILES, type Face, type FontFile } from './fontFiles';

/**
 * The fonts Markdown to PDF writes with, all from the Noto family (SIL Open
 * Font License): Noto Sans for text, Noto Sans Mono for code, and Noto Sans
 * JP for Japanese and Chinese characters. They are copied into the build
 * (vite.config.ts) and fetched from the site only when a document needs
 * them; Noto Sans JP (about 5.7 MB a weight) only for a document with
 * Japanese or Chinese text. Each is embedded as a subset of the characters
 * used, so a PDF stays small.
 */

export type { Face, FontFile } from './fontFiles';

/** Reads a font file's bytes. */
export type FontLoader = (font: FontFile) => Promise<Uint8Array>;

/** In the app: fetched from this site (from node_modules while developing). */
export const fetchFont: FontLoader = async ({ file, source }) => {
  const url = new URL(import.meta.env.DEV ? `/node_modules/${source}` : `${import.meta.env.BASE_URL}assets/fonts/${file}`, location.href);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${file}: ${res.status} ${res.statusText}`);
  return new Uint8Array(await res.arrayBuffer());
};

/** How a piece of text is set. */
export interface TextStyle {
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

/** Characters written with Noto Sans JP: Chinese characters, kana, and CJK punctuation and full-width forms. */
export const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303F\u31F0-\u31FF\uFF00-\uFFEF\u30FC]/u;

const sansFace = (s: TextStyle): Face => (s.bold ? (s.italic ? 'sansBoldItalic' : 'sansBold') : s.italic ? 'sansItalic' : 'sans');
const cjkFace = (s: TextStyle): Face => (s.bold ? 'cjkBold' : 'cjk');

/** Faces to try for a character, best first. */
const candidates = (s: TextStyle): Face[] => (s.code ? ['mono', sansFace(s), cjkFace(s)] : [sansFace(s), cjkFace(s), 'mono']);

interface Loaded {
  pdf: PDFFont;
  has: (codePoint: number) => boolean;
}

/** A run of text set in one face. */
export interface Shaped {
  text: string;
  face: Face;
}

export class Fonts {
  private loaded = new Map<Face, Loaded>();
  /** Characters no face has, shown as "?". */
  readonly missing = new Set<string>();

  constructor(
    private readonly doc: PDFDocument,
    private readonly load: FontLoader,
  ) {
    doc.registerFontkit(fontkit);
  }

  private async add(face: Face): Promise<void> {
    if (this.loaded.has(face)) return;
    const pdf = await this.doc.embedFont(padGlyphs(await this.load(FONT_FILES[face])), { subset: true });
    // pdf-lib's embedder keeps the parsed font (fontkit), which says which characters it has.
    const font = (pdf as unknown as { embedder: { font: { hasGlyphForCodePoint(cp: number): boolean } } }).embedder.font;
    this.loaded.set(face, { pdf, has: (cp) => font.hasGlyphForCodePoint(cp) });
  }

  /**
   * Load the faces that a document's text needs: the faces its styles use,
   * then Noto Sans JP for Japanese and Chinese characters, and Noto Sans Mono
   * for symbols only it has.
   */
  async prepare(texts: Iterable<{ text: string; style: TextStyle }>): Promise<void> {
    const all = [...texts];
    await this.add('sans'); // Page numbers and markers.
    for (const { style } of all) await this.add(candidates(style)[0]!);
    const uncovered: { ch: string; style: TextStyle }[] = [];
    for (const { text, style } of all) {
      const first = this.loaded.get(candidates(style)[0]!)!;
      for (const ch of text) if (!/\s|\p{M}/u.test(ch) && !first.has(ch.codePointAt(0)!)) uncovered.push({ ch, style });
    }
    for (const { ch, style } of uncovered) if (CJK.test(ch)) await this.add(cjkFace(style));
    if (uncovered.some(({ ch, style }) => !this.pick(ch, style))) await this.add('mono');
    for (const { ch, style } of uncovered) if (!this.pick(ch, style)) this.missing.add(ch);
  }

  /** The first loaded face that has the character, if any. */
  private pick(ch: string, style: TextStyle): Face | undefined {
    const cp = ch.codePointAt(0)!;
    return candidates(style).find((f) => this.loaded.get(f)?.has(cp));
  }

  /** Split text into runs by the face that sets each character. Spaces and combining marks stay with the run they're in. */
  shape(text: string, style: TextStyle): Shaped[] {
    const primary = candidates(style).find((f) => this.loaded.has(f))!;
    const out: Shaped[] = [];
    for (const ch of text) {
      let face = out.at(-1)?.face ?? primary;
      let c = ch;
      if (!/\s|\p{M}/u.test(ch)) {
        const found = this.pick(ch, style);
        face = found ?? primary;
        if (!found) c = '?';
      }
      const last = out.at(-1);
      if (last && last.face === face) last.text += c;
      else out.push({ text: c, face });
    }
    return out;
  }

  font(face: Face): PDFFont {
    return this.loaded.get(face)!.pdf;
  }

  width(text: string, face: Face, size: number): number {
    return this.font(face).widthOfTextAtSize(text, size);
  }
}
