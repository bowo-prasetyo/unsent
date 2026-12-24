import { CJK, type Face, type Shaped, type TextStyle } from './fonts';

/**
 * Line breaking for Markdown to PDF: text is broken at spaces, and anywhere
 * between Japanese or Chinese characters, which are written without spaces,
 * except before closing punctuation (。、」…) or after opening punctuation
 * (「（…), as Japanese typesetting rules (kinsoku) require. A word longer
 * than the line, such as a long web address, is broken between characters.
 */

export interface InlineStyle extends TextStyle {
  strike?: boolean;
  /** An http(s) or mailto address, or "#heading" within the document. */
  link?: string;
}

/** Inline content: text in a style, or a hard line break. */
export type Inline = { text: string; style: InlineStyle } | { br: true };

/** What line breaking needs from the fonts. */
export interface Measurer {
  shape(text: string, style: TextStyle): Shaped[];
  width(text: string, face: Face, size: number): number;
}

/** Text in one face and style, placed on a line. */
export interface Piece {
  text: string;
  face: Face;
  style: InlineStyle;
  /** From the start of the line, in points. */
  x: number;
  width: number;
}

export interface Line {
  pieces: Piece[];
  width: number;
}

/** Characters a line must not start with. */
const NO_START = new Set([...'、。，．・：；？！ー…‥）」』】〕〉》〙〗｝］’”ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ々〻゛゜ゝゞヽヾ,.!?:;)]}%']);
/** Characters a line must not end with. */
const NO_END = new Set([...'（「『【〔〈《〘〖｛［‘“([{']);

const canBreakBetween = (a: string, b: string) => (CJK.test(a) || CJK.test(b)) && !NO_START.has(b) && !NO_END.has(a);

interface Part {
  text: string;
  style: InlineStyle;
}

/** An unbreakable chunk, the space after it (dropped at a line end), or a hard break. */
interface Atom {
  parts: Part[];
  space: Part | null;
  hard: boolean;
}

function toAtoms(items: Inline[]): Atom[] {
  const atoms: Atom[] = [];
  let cur: Atom = { parts: [], space: null, hard: false };
  let prev = '';
  const push = (text: string, style: InlineStyle) => {
    const last = cur.parts.at(-1);
    if (last && last.style === style) last.text += text;
    else cur.parts.push({ text, style });
  };
  const finish = () => {
    if (cur.parts.length || cur.space || cur.hard) atoms.push(cur);
    cur = { parts: [], space: null, hard: false };
  };
  for (const item of items) {
    if ('br' in item) {
      cur.hard = true;
      finish();
      prev = '';
      continue;
    }
    for (const ch of item.text) {
      if (ch === ' ' || ch === '\t' || ch === '\n') {
        if (!cur.space && (cur.parts.length || atoms.length)) cur.space = { text: ' ', style: item.style };
        prev = ' ';
        continue;
      }
      if (cur.space || (prev && prev !== ' ' && canBreakBetween(prev, ch))) finish();
      push(ch, item.style);
      prev = ch;
    }
  }
  finish();
  return atoms;
}

/** Break inline content into lines no wider than `maxWidth`. */
export function breakLines(items: Inline[], width: number, size: number, m: Measurer): Line[] {
  // Rounding: a table column sized to its text's measured width must still hold it on one line.
  const maxWidth = width + 0.01;
  const lines: Line[] = [];
  let pieces: Piece[] = [];
  let x = 0;
  let pendingSpace: Part | null = null;

  const shapeParts = (parts: Part[]) =>
    parts.flatMap((p) => m.shape(p.text, p.style).map((s) => ({ ...s, style: p.style, width: m.width(s.text, s.face, size) })));
  const place = (shaped: { text: string; face: Face; style: InlineStyle; width: number }[]) => {
    for (const s of shaped) {
      const last = pieces.at(-1);
      if (last && last.face === s.face && last.style === s.style) {
        last.text += s.text;
        last.width += s.width;
      } else pieces.push({ ...s, x });
      x += s.width;
    }
  };
  const flush = () => {
    lines.push({ pieces, width: x });
    pieces = [];
    x = 0;
    pendingSpace = null;
  };

  for (const atom of toAtoms(items)) {
    const shaped = shapeParts(atom.parts);
    const w = shaped.reduce((n, s) => n + s.width, 0);
    const space = pendingSpace ? shapeParts([pendingSpace]) : [];
    const spaceW = space.reduce((n, s) => n + s.width, 0);
    if (pieces.length && x + spaceW + w > maxWidth) flush();
    else if (pieces.length) place(space);
    if (w > maxWidth) {
      // Longer than a whole line: break between characters.
      for (const s of shaped) {
        for (const ch of s.text) {
          const cw = m.width(ch, s.face, size);
          if (pieces.length && x + cw > maxWidth) flush();
          place([{ text: ch, face: s.face, style: s.style, width: cw }]);
        }
      }
    } else place(shaped);
    pendingSpace = atom.space;
    if (atom.hard) flush();
  }
  if (pieces.length || !lines.length) flush();
  return lines;
}

/** The width of the widest unbreakable chunk (a word, or one Japanese or Chinese character): the narrowest a column can be. */
export function longestWord(items: Inline[], size: number, m: Measurer): number {
  let widest = 0;
  for (const atom of toAtoms(items)) {
    const w = atom.parts.reduce((n, p) => n + m.shape(p.text, p.style).reduce((k, s) => k + m.width(s.text, s.face, size), 0), 0);
    widest = Math.max(widest, w);
  }
  return widest;
}
