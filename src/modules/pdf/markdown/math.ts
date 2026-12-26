import { liteAdaptor, type LiteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import type { LiteElement } from 'mathjax-full/js/adaptors/lite/Element.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { multiply, parseColor, type Clip, type MathBox, type MathColor, type MathItem, type Matrix } from './mathBox';

/**
 * Equations, typeset by MathJax (TeX in, SVG out) and kept as outlines.
 * MathJax's fonts are drawn as paths, so no font file is needed; letters
 * MathJax has no glyph for (\text{é}, Japanese) come back as text and are
 * written with the document's fonts. Loaded only for documents with
 * equations.
 */

/** MathJax's letters look small next to Noto Sans (lower x-height): they are drawn this much larger, as browsers do. */
export const MATH_SCALE = 1.15;

// Not \require or autoload (they load files), nor noerrors / noundefined, which would hide mistakes.
const PACKAGES = AllPackages.filter((p) => !['noerrors', 'noundefined', 'require', 'autoload'].includes(p));

export interface MathRenderer {
  render(tex: string, display: boolean): MathBox;
  /** TeX that could not be read, shown in red as written. */
  errors: string[];
}

let shared: MathRenderer | null = null;

/** The renderer, made once (MathJax's set-up is slow), with no errors yet. */
export function mathRenderer(): MathRenderer {
  shared ??= createMathRenderer();
  shared.errors.length = 0;
  return shared;
}

function createMathRenderer(): MathRenderer {
  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  const errors: string[] = [];
  const tex = new TeX({
    packages: PACKAGES,
    formatError: (jax: TeX<unknown, unknown, unknown>, err: Error) => {
      errors.push(err.message);
      return jax.formatError(err as never);
    },
  });
  const doc = mathjax.document('', { InputJax: tex, OutputJax: new SVG({ fontCache: 'none' }) });
  return {
    errors,
    render(source, display) {
      const before = errors.length;
      let container = doc.convert(source, { display, ...METRICS }) as LiteElement;
      if (errors.length > before) {
        // Shown as written, in red, rather than MathJax's error message.
        const delimiter = [...'|!"#+=@~;:'].find((c) => !source.includes(c));
        if (delimiter) container = doc.convert(`\\color{red}{\\verb${delimiter}${source.replace(/\s+/g, ' ')}${delimiter}}`, { display, ...METRICS }) as LiteElement;
      }
      const svg = adaptor.firstChild(container) as LiteElement;
      return toBox(adaptor, svg, source, display);
    },
  };
}

/** The sizes MathJax is told it works with: 1 ex is 8 px (in its own units, 442, the TeX fonts' x-height). */
const EX_PX = 8;
const METRICS = { em: 16, ex: EX_PX, containerWidth: 80 * 16 };

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

interface Viewport {
  w: number;
  h: number;
}

function toBox(adaptor: LiteAdaptor, svg: LiteElement, tex: string, display: boolean): MathBox {
  const unit = MATH_SCALE / 1000;
  const width = adaptor.getAttribute(svg, 'width') as string | null;
  if (width?.endsWith('%')) return fullWidthBox(adaptor, svg, tex, display, unit);
  const [minX, minY, w, h] = (adaptor.getAttribute(svg, 'viewBox') ?? '0 0 0 0').split(/[\s,]+/).map(Number) as [number, number, number, number];
  const items: MathItem[] = [];
  walkChildren(adaptor, svg, IDENTITY, null, [], { w, h }, items);
  return { tex, display, width: w * unit, height: -minY * unit, depth: (h + minY) * unit, unit, left: minX, items };
}

/**
 * A numbered equation (\tag, or a numbered environment): MathJax makes it
 * as wide as the page, in pixels, with the equation centred and its number
 * at the right edge, left for the browser to place. It is laid out here at
 * a given width: at first the narrowest that holds both, and again at the
 * text's width when it is shown on its own.
 */
function fullWidthBox(adaptor: LiteAdaptor, svg: LiteElement, tex: string, display: boolean, unit: number): MathBox {
  const style = (adaptor.getAttribute(svg, 'style') as string | null) ?? '';
  const ex = (value: string | null | undefined) => parseFloat(value ?? '') || 0;
  const heightPx = ex(adaptor.getAttribute(svg, 'height') as string) * EX_PX;
  const depthPx = -ex(/vertical-align:\s*(-?[\d.]+)ex/.exec(style)?.[1]) * EX_PX;
  // MathJax's units to pixels, from the scale on its first group.
  const first = adaptor.childNodes(svg).find((n) => adaptor.kind(n) === 'g') as LiteElement | undefined;
  const px = Math.abs(parseTransform((first && (adaptor.getAttribute(first, 'transform') as string)) || '')[0]) || EX_PX / 442;
  const minWidth = (ex(/min-width:\s*([\d.]+)ex/.exec(style)?.[1]) * EX_PX) / px;
  // Pixels, y down from the top, to MathJax's units with the baseline at y = 0.
  const toUnits: Matrix = [1 / px, 0, 0, 1 / px, 0, -(heightPx - depthPx) / px];
  const layout = (widthUnits: number) => {
    const items: MathItem[] = [];
    walkChildren(adaptor, svg, toUnits, null, [], { w: Math.max(widthUnits, minWidth) * px, h: heightPx }, items);
    return items;
  };
  return {
    tex,
    display,
    width: minWidth * unit,
    height: (heightPx - depthPx) / px * unit,
    depth: (depthPx / px) * unit,
    unit,
    left: 0,
    items: layout(minWidth),
    fill: (widthEm) => ({ width: Math.max(widthEm, minWidth * unit), items: layout(widthEm / unit) }),
  };
}

function walkChildren(adaptor: LiteAdaptor, node: LiteElement, m: Matrix, color: MathColor, clips: Clip[], vp: Viewport, out: MathItem[]) {
  for (const child of adaptor.childNodes(node)) {
    if (adaptor.kind(child) === '#text' || adaptor.kind(child) === '#comment') continue;
    walk(adaptor, child as LiteElement, m, color, clips, vp, out);
  }
}

function walk(adaptor: LiteAdaptor, el: LiteElement, parent: Matrix, parentColor: MathColor, clips: Clip[], vp: Viewport, out: MathItem[]) {
  const kind = adaptor.kind(el);
  const attr = (name: string) => adaptor.getAttribute(el, name) as string | null;
  const num = (name: string, fallback = 0) => {
    const v = parseFloat(attr(name) ?? '');
    return Number.isFinite(v) ? v : fallback;
  };
  const transform = attr('transform');
  const m = transform ? multiply(parent, parseTransform(transform)) : parent;
  const own = parseColor(attr('fill') ?? attr('stroke'));
  const color = own === undefined ? parentColor : own;
  const cls = attr('class') ?? '';
  const dash = /dashed/.test(cls) ? [140, 140] : /dotted/.test(cls) ? [0, 140] : [];

  switch (kind) {
    case 'g':
    case 'a':
      walkChildren(adaptor, el, m, color, clips, vp, out);
      return;
    case 'svg': {
      // A nested viewport (stretched delimiters, wide accents, an equation and its number): placed,
      // scaled as preserveAspectRatio says, and clipped to its box. Sizes may be percentages of the
      // viewport it is in, and are 100% when not given.
      const length = (name: string, of: number, fallback: number) => {
        const v = attr(name);
        if (v === null) return fallback;
        const n = parseFloat(v);
        return Number.isFinite(n) ? (v.trim().endsWith('%') ? (n / 100) * of : n) : fallback;
      };
      const [vx = 0, vy = 0, vw = 0, vh = 0] = (attr('viewBox') ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
      const x = length('x', vp.w, 0);
      const y = length('y', vp.h, 0);
      const width = length('width', vp.w, vp.w);
      const height = length('height', vp.h, vp.h);
      let inner: Matrix = multiply(m, [1, 0, 0, 1, x, y]);
      if (vw && vh) inner = multiply(inner, viewBoxMatrix(attr('preserveAspectRatio'), width, height, vx, vy, vw, vh));
      walkChildren(adaptor, el, inner, color, [...clips, { m, x, y, w: width, h: height }], vw && vh ? { w: vw, h: vh } : { w: width, h: height }, out);
      return;
    }
    case 'path': {
      const d = attr('d');
      if (d) out.push({ kind: 'path', d, m, color, clip: clips });
      return;
    }
    case 'rect': {
      const frame = attr('data-frame') !== null || attr('data-line') !== null ? num('stroke-width', 70) : 0;
      out.push({ kind: 'rect', x: num('x'), y: num('y'), w: num('width'), h: num('height'), frame, dash, m, color, clip: clips });
      return;
    }
    case 'line':
      out.push({ kind: 'line', x1: num('x1'), y1: num('y1'), x2: num('x2'), y2: num('y2'), width: num('stroke-width', 70), dash, m, color, clip: clips });
      return;
    case 'text': {
      const text = adaptor.textContent(el);
      if (text) out.push({ kind: 'text', text, size: num('font-size', 1000), m: multiply(m, [1, 0, 0, 1, num('x'), num('y')]), color, clip: clips });
      return;
    }
    default:
      // title, desc, defs, style: nothing to draw.
      return;
  }
}

/** How a viewBox fills its viewport, as SVG's preserveAspectRatio says (default: centred, whole). */
function viewBoxMatrix(aspect: string | null, width: number, height: number, vx: number, vy: number, vw: number, vh: number): Matrix {
  const [align = 'xMidYMid', fit = 'meet'] = (aspect ?? '').trim().split(/\s+/).filter(Boolean);
  if (align === 'none') return [width / vw, 0, 0, height / vh, -vx * (width / vw), -vy * (height / vh)];
  const s = fit === 'slice' ? Math.max(width / vw, height / vh) : Math.min(width / vw, height / vh);
  const place = (where: string, room: number) => (where === 'Min' ? 0 : where === 'Max' ? room : room / 2);
  const ax = place(/x(Min|Mid|Max)/.exec(align)?.[1] ?? 'Mid', width - vw * s);
  const ay = place(/Y(Min|Mid|Max)/.exec(align)?.[1] ?? 'Mid', height - vh * s);
  return [s, 0, 0, s, ax - vx * s, ay - vy * s];
}

/** An SVG transform attribute, as one matrix. */
export function parseTransform(value: string): Matrix {
  let m: Matrix = IDENTITY;
  for (const [, name, args] of value.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const n = args!.split(/[\s,]+/).filter(Boolean).map(Number);
    let t: Matrix = IDENTITY;
    if (name === 'translate') t = [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0];
    else if (name === 'scale') t = [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0];
    else if (name === 'matrix' && n.length === 6) t = n as Matrix;
    else if (name === 'rotate') {
      const r = ((n[0] ?? 0) * Math.PI) / 180;
      const [cx = 0, cy = 0] = [n[1], n[2]];
      t = multiply(multiply([1, 0, 0, 1, cx, cy], [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]), [1, 0, 0, 1, -cx, -cy]);
    } else if (name === 'skewX') t = [1, 0, Math.tan(((n[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
    else if (name === 'skewY') t = [1, Math.tan(((n[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    m = multiply(m, t);
  }
  return m;
}
