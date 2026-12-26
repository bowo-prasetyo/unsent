import {
  clip,
  concatTransformationMatrix,
  endPath,
  fill,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  setCharacterSqueeze,
  setDashPattern,
  setFillingColor,
  setLineWidth,
  setStrokingColor,
  setTextRenderingMode,
  stroke,
  TextRenderingMode,
  type PDFOperator,
  type PDFPage,
  type RGB,
} from 'pdf-lib';
import type { Fonts } from './fonts';
import { svgPathOperators } from './svgPath';

/**
 * An equation, laid out by MathJax (see math.ts) and kept as the outlines
 * it draws, so it can be placed on a line like a word and drawn there.
 * Coordinates are MathJax's: thousandths of its em, y down, the baseline at
 * y = 0.
 */

/** [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = [number, number, number, number, number, number];

/** A colour MathJax was asked for (\color, or red for an error), or null for the text's own. */
export type MathColor = RGB | null;

export interface Clip {
  m: Matrix;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type MathItem = { clip: Clip[]; m: Matrix; color: MathColor } & (
  | { kind: 'path'; d: string }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; frame: number; dash: number[] }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; width: number; dash: number[] }
  | { kind: 'text'; text: string; size: number }
);

export interface MathBox {
  /** As written, for the PDF's text (copying, searching) and the bookmarks. */
  tex: string;
  display: boolean;
  /** In ems of the text around it. */
  width: number;
  height: number;
  depth: number;
  /** Ems of the text around it in one MathJax unit. */
  unit: number;
  /** MathJax's left edge (usually 0). */
  left: number;
  items: MathItem[];
  /** For a numbered equation: laid out again as wide as the text (in ems), its number at the right edge. */
  fill?: (width: number) => { width: number; items: MathItem[] };
}

export const multiply = (p: Matrix, q: Matrix): Matrix => [
  p[0] * q[0] + p[2] * q[1],
  p[1] * q[0] + p[3] * q[1],
  p[0] * q[2] + p[2] * q[3],
  p[1] * q[2] + p[3] * q[3],
  p[0] * q[4] + p[2] * q[5] + p[4],
  p[1] * q[4] + p[3] * q[5] + p[5],
];

function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-9;
  const [a, b, c, d, e, f] = m;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

const FLIP: Matrix = [1, 0, 0, -1, 0, 0];
const cm = (m: Matrix) => concatTransformationMatrix(...(m.map((n) => Math.round(n * 1e6) / 1e6) as Matrix));

/**
 * Draw an equation with its baseline at (x, baseline), `size` points to the
 * em. Its TeX is written behind it as invisible text, so the PDF's text
 * (copied, searched, or read by PDF to text) holds the equation as written.
 */
export function drawMath(page: PDFPage, box: MathBox, x: number, baseline: number, size: number, color: RGB, fonts: Fonts): void {
  const k = size * box.unit;
  // MathJax's units, y down, to the page's points, y up.
  const base: Matrix = [k, 0, 0, -k, x - box.left * k, baseline];
  for (const item of box.items) {
    const ops: PDFOperator[] = [pushGraphicsState()];
    let current: Matrix = [1, 0, 0, 1, 0, 0];
    for (const c of item.clip) {
      const m = multiply(base, c.m);
      ops.push(cm(multiply(invert(current), m)), rectangle(c.x, c.y, c.w, c.h), clip(), endPath());
      current = m;
    }
    const to = (m: Matrix) => cm(multiply(invert(current), multiply(base, m)));
    const ink = item.color ?? color;
    if (item.kind === 'path') {
      ops.push(to(item.m), setFillingColor(ink), ...svgPathOperators(item.d), fill());
    } else if (item.kind === 'rect') {
      ops.push(to(item.m));
      if (item.frame) ops.push(setStrokingColor(ink), setLineWidth(item.frame), setDashPattern(item.dash, 0), rectangle(item.x, item.y, item.w, item.h), stroke());
      else ops.push(setFillingColor(ink), rectangle(item.x, item.y, item.w, item.h), fill());
    } else if (item.kind === 'line') {
      ops.push(to(item.m), setStrokingColor(ink), setLineWidth(item.width), setDashPattern(item.dash, 0), moveTo(item.x1, item.y1), lineTo(item.x2, item.y2), stroke());
    } else {
      page.pushOperators(...ops, to(multiply(item.m, FLIP)));
      let tx = 0;
      for (const s of fonts.shape(item.text, {})) {
        page.drawText(s.text, { x: tx, y: 0, size: item.size, font: fonts.font(s.face), color: ink });
        tx += fonts.width(s.text, s.face, item.size);
      }
      page.pushOperators(popGraphicsState());
      continue;
    }
    ops.push(popGraphicsState());
    page.pushOperators(...ops);
  }
  invisibleText(page, box, x, baseline, size, fonts);
}

/** The TeX, invisible, squeezed to the equation's width. */
function invisibleText(page: PDFPage, box: MathBox, x: number, baseline: number, size: number, fonts: Fonts) {
  const tex = box.tex.replace(/\s+/g, ' ').trim();
  if (!tex) return;
  const shaped = fonts.shape(tex, {});
  const natural = shaped.reduce((n, s) => n + fonts.width(s.text, s.face, size), 0);
  const squeeze = natural > 0 ? Math.max(1, Math.min(1000, ((box.width * size) / natural) * 100)) : 100;
  page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible), setCharacterSqueeze(Math.round(squeeze * 100) / 100));
  let tx = x;
  for (const s of shaped) {
    page.drawText(s.text, { x: tx, y: baseline, size, font: fonts.font(s.face) });
    tx += (fonts.width(s.text, s.face, size) * squeeze) / 100;
  }
  page.pushOperators(popGraphicsState());
}

/** Every character an equation writes as text (\text{é}, and its TeX), for choosing fonts. */
export function* mathTexts(box: MathBox): Generator<string> {
  yield box.tex;
  for (const item of box.items) if (item.kind === 'text') yield item.text;
}

// CSS colour names \color may use (the 16 basic ones and a few more), and #rgb / #rrggbb.
const NAMED: Record<string, string> = {
  black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', blue: '0000ff', yellow: 'ffff00', cyan: '00ffff', magenta: 'ff00ff',
  gray: '808080', grey: '808080', silver: 'c0c0c0', maroon: '800000', olive: '808000', lime: '00ff00', teal: '008080', navy: '000080',
  purple: '800080', fuchsia: 'ff00ff', aqua: '00ffff', orange: 'ffa500', brown: 'a52a2a', pink: 'ffc0cb', violet: 'ee82ee', darkgreen: '006400',
  darkblue: '00008b', darkred: '8b0000', gold: 'ffd700', indigo: '4b0082',
};

export function parseColor(value: string | null | undefined): MathColor | undefined {
  if (!value) return undefined;
  const v = value.trim().toLowerCase();
  if (v === 'currentcolor' || v === 'none' || v === 'inherit') return null;
  let hex = NAMED[v] ?? (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v)?.[1] ?? null);
  const fn = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(v);
  if (fn) return rgb(+fn[1]! / 255, +fn[2]! / 255, +fn[3]! / 255);
  if (!hex) return null;
  if (hex.length === 3) hex = [...hex].map((c) => c + c).join('');
  return rgb(parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255);
}
