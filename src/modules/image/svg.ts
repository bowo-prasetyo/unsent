/**
 * SVG, read as text: its size in CSS pixels, what it refers to, and the
 * copy of it that is drawn at a given size. Pure functions, so they run in
 * the worker, on the page and in tests alike. The drawing itself happens
 * on the page (svgRender.ts), because browsers draw SVG only there.
 */
import { findSvgRoot } from '../../core/svgRoot';
import { planResize, type FitMode } from './geometry';
import type { ImageSize } from './imageInfo';

/** The root element's start tag, from "<" to ">" (attribute values may hold ">"). */
function rootTag(text: string): { start: number; end: number; tag: string } | null {
  const root = findSvgRoot(text);
  if (typeof root !== 'object') return null;
  let quote = '';
  for (let i = root.start; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return { start: root.start, end: i + 1, tag: text.slice(root.start, i + 1) };
  }
  return null;
}

const attrPattern = (name: string) => new RegExp(`(\\s)${name}\\s*=\\s*("[^"]*"|'[^']*')`, 'i');

function attr(tag: string, name: string): string | undefined {
  const m = attrPattern(name).exec(tag);
  return m ? m[2]!.slice(1, -1).trim() : undefined;
}

/** CSS pixels per unit (CSS Values 4: 1in = 96px). Relative units (%, em) have no size of their own. */
const UNITS: Record<string, number> = { '': 1, px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6 };

/** A length in CSS pixels, or undefined when it is relative, "auto" or invalid. */
export function svgLength(value: string | undefined): number | undefined {
  const m = value ? /^([+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z]*)$/i.exec(value.trim()) : null;
  if (!m) return undefined;
  const unit = UNITS[m[2]!.toLowerCase()];
  const n = unit === undefined ? NaN : Number(m[1]) * unit;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function viewBox(tag: string): { width: number; height: number } | undefined {
  const parts = attr(tag, 'viewBox')?.split(/[\s,]+/).map(Number);
  if (!parts || parts.length !== 4 || parts.some((n) => !Number.isFinite(n)) || parts[2]! <= 0 || parts[3]! <= 0) return undefined;
  return { width: parts[2]!, height: parts[3]! };
}

export interface SvgSize extends ImageSize {
  /** True when the SVG states no size and no proportions, so browsers' default of 300 × 150 is used. */
  assumed?: boolean;
}

/** Browsers draw an SVG that says nothing about its size at 300 × 150 (CSS 2, replaced elements). */
const DEFAULT_SIZE = { width: 300, height: 150 };

/**
 * The size an SVG is drawn at by default, in CSS pixels: its width and
 * height, or what its viewBox implies for a missing or relative one.
 */
export function svgSize(text: string): SvgSize | null {
  const root = rootTag(text);
  if (!root) return null;
  const w = svgLength(attr(root.tag, 'width'));
  const h = svgLength(attr(root.tag, 'height'));
  const box = viewBox(root.tag);
  if (w && h) return { width: w, height: h };
  if (box) {
    if (w) return { width: w, height: (w * box.height) / box.width };
    if (h) return { width: (h * box.width) / box.height, height: h };
    return { width: box.width, height: box.height };
  }
  return { width: w ?? DEFAULT_SIZE.width, height: h ?? DEFAULT_SIZE.height, assumed: !w && !h };
}

/**
 * Decode an SVG file's bytes: UTF-16 by its byte-order mark, otherwise the
 * encoding its XML declaration names, otherwise UTF-8.
 */
export function decodeSvg(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const declared = /^\s*<\?xml[^>]*\sencoding\s*=\s*["']([^"']+)["']/.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 256)))?.[1];
  if (declared) {
    try {
      return new TextDecoder(declared).decode(bytes);
    } catch {
      /* A label the browser doesn't know: read it as UTF-8. */
    }
  }
  return new TextDecoder('utf-8').decode(bytes);
}

const num = (n: number) => String(Math.round(n * 1000) / 1000);

/**
 * The SVG to draw at exactly `width` × `height` pixels: the root's width and
 * height set to that size, with a viewBox so the drawing scales rather than
 * being cut off, and preserveAspectRatio="none" when it is to be stretched.
 * The XML declaration's encoding is changed to UTF-8, which the copy is
 * written in.
 */
export function svgAtSize(text: string, width: number, height: number, stretch: boolean): string {
  const root = rootTag(text);
  if (!root) throw new Error('not an SVG');
  let tag = root.tag;
  if (!viewBox(tag)) {
    const size = svgSize(text)!;
    tag = setAttr(tag, 'viewBox', `0 0 ${num(size.width)} ${num(size.height)}`);
  }
  tag = setAttr(setAttr(tag, 'width', num(width)), 'height', num(height));
  if (stretch) tag = setAttr(tag, 'preserveAspectRatio', 'none');
  const prolog = text.slice(0, root.start).replace(/^(\s*<\?xml[^>]*\sencoding\s*=\s*)(["'])[^"']*\2/, '$1$2UTF-8$2');
  return prolog + tag + text.slice(root.end);
}

function setAttr(tag: string, name: string, value: string): string {
  const pattern = attrPattern(name);
  if (pattern.test(tag)) return tag.replace(pattern, `$1${name}="${value}"`);
  // After the element name: "<svg" or "<svg:svg".
  return tag.replace(/^<[\w.:-]+/, (open) => `${open} ${name}="${value}"`);
}

/** Whether the SVG holds scripts or event handlers. They never run here: SVG is drawn as an image. */
export function svgHasScripts(text: string): boolean {
  return /<([\w.-]+:)?script\b|\son[a-z]+\s*=/i.test(text);
}

/** Whether the SVG refers to files outside itself (images, fonts, stylesheets), which are not loaded when it is drawn as an image. */
export function svgHasExternalReferences(text: string): boolean {
  return /\b(?:xlink:)?href\s*=\s*["']\s*(?:https?:|\/\/|(?!#|data:)[\w./-]+\.(?:png|jpe?g|gif|webp|svg|css)\b)|@import\b|url\(\s*["']?\s*(?:https?:|\/\/)|<\?xml-stylesheet\b/i.test(text);
}

/** The longest side an SVG is drawn at: what every browser's canvas allows. */
export const MAX_SVG_SIDE = 16_384;

export interface SvgDrawPlan extends ImageSize {
  /** The width and height scale differently (Resize, "Stretch to exact size"). */
  stretch: boolean;
  /** The size asked for was larger than MAX_SVG_SIDE, so it was drawn smaller. */
  limited: boolean;
}

/**
 * The size, in pixels, to draw an SVG at: exactly the size a resize asks for,
 * since a vector image loses nothing by being enlarged; otherwise its own
 * size times `scale`.
 */
export function svgDrawPlan(size: ImageSize, scale: number, resize?: { width: number; height: number; fit: FitMode }): SvgDrawPlan {
  let kx = scale;
  let ky = scale;
  if (resize) {
    const plan = planResize(size, resize, resize.fit, true);
    kx = plan.width / plan.sw;
    ky = plan.height / plan.sh;
  }
  let width = size.width * kx;
  let height = size.height * ky;
  const longest = Math.max(width, height);
  const limited = longest > MAX_SVG_SIDE;
  if (limited) {
    width *= MAX_SVG_SIDE / longest;
    height *= MAX_SVG_SIDE / longest;
  }
  return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)), stretch: Math.abs(kx - ky) > 1e-6 * Math.max(kx, ky), limited };
}
