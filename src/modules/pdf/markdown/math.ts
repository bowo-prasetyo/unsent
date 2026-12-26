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
      let container = doc.convert(source, { display }) as LiteElement;
      if (errors.length > before) {
        // Shown as written, in red, rather than MathJax's error message.
        const delimiter = [...'|!"#+=@~;:'].find((c) => !source.includes(c));
        if (delimiter) container = doc.convert(`\\color{red}{\\verb${delimiter}${source.replace(/\s+/g, ' ')}${delimiter}}`, { display }) as LiteElement;
      }
      const svg = adaptor.firstChild(container) as LiteElement;
      return toBox(adaptor, svg, source, display);
    },
  };
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function toBox(adaptor: LiteAdaptor, svg: LiteElement, tex: string, display: boolean): MathBox {
  const [minX, minY, w, h] = (adaptor.getAttribute(svg, 'viewBox') ?? '0 0 0 0').split(/[\s,]+/).map(Number) as [number, number, number, number];
  const unit = MATH_SCALE / 1000;
  const items: MathItem[] = [];
  walkChildren(adaptor, svg, IDENTITY, null, [], items);
  return { tex, display, width: w * unit, height: -minY * unit, depth: (h + minY) * unit, unit, left: minX, items };
}

function walkChildren(adaptor: LiteAdaptor, node: LiteElement, m: Matrix, color: MathColor, clips: Clip[], out: MathItem[]) {
  for (const child of adaptor.childNodes(node)) {
    if (adaptor.kind(child) === '#text' || adaptor.kind(child) === '#comment') continue;
    walk(adaptor, child as LiteElement, m, color, clips, out);
  }
}

function walk(adaptor: LiteAdaptor, el: LiteElement, parent: Matrix, parentColor: MathColor, clips: Clip[], out: MathItem[]) {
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
      walkChildren(adaptor, el, m, color, clips, out);
      return;
    case 'svg': {
      // A nested viewport (stretched delimiters, wide accents): placed, scaled and clipped to its box.
      const [vx, vy, vw, vh] = (attr('viewBox') ?? '').split(/[\s,]+/).map(Number);
      const x = num('x');
      const y = num('y');
      const width = num('width', vw ?? 0);
      const height = num('height', vh ?? 0);
      let inner: Matrix = multiply(m, [1, 0, 0, 1, x, y]);
      if (vw && vh) {
        const s = Math.min(width / vw, height / vh);
        inner = multiply(inner, [s, 0, 0, s, (width - vw * s) / 2 - vx! * s, (height - vh * s) / 2 - vy! * s]);
      }
      walkChildren(adaptor, el, inner, color, [...clips, { m, x, y, w: width, h: height }], out);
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
