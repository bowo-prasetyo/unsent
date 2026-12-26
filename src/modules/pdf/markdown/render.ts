import { tm, tmn } from '../../../i18n/messages';
import { Marked, type Token, type Tokens } from 'marked';
import {
  concatTransformationMatrix,
  drawObject,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFString,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  type PDFPage,
  type PDFRef,
  type RGB,
} from 'pdf-lib';
import type { StudioFile } from '../../../core/types';
import { boxMatrix, PAGE_SIZES, POINTS_PER_PIXEL, swapsAxes } from '../imageLayout';
import { embedImage, type Embedded } from '../fromImages';
import { decodeEntities } from './entities';
import { Fonts, type Face, type FontLoader, type TextStyle } from './fonts';
import { breakLines, longestWord, type Inline, type InlineStyle, type Line } from './lines';
import { drawMath, mathTexts, type MathBox } from './mathBox';
import { hasMath, isMath, isMathFence, mathExtension } from './mathSyntax';

/**
 * Markdown to PDF: the Markdown is parsed with marked (GitHub-flavoured:
 * tables, task lists, strikethrough, autolinks) and laid out here, page by
 * page, with real text (selectable and searchable), clickable links, a
 * bookmark for each heading and pictures from the files given with it.
 *
 * Nothing is fetched from the web: a picture is shown when its file is
 * added with the Markdown (or written into it as a data: address); a
 * picture on the web is named in a warning instead. HTML in the Markdown is
 * not run: line breaks, bold, italics, code, links and pictures in it are
 * kept, and other tags are dropped, keeping their text.
 *
 * Equations ($…$, $$…$$, \(…\), \[…\], ```math) are typeset with MathJax
 * (math.ts), loaded only for documents that have them, and drawn as
 * outlines, with their TeX behind them as invisible text.
 */

const markdown = new Marked({ gfm: true }, mathExtension);

/** Typesets TeX; null when a document has no equations. */
type RenderMath = ((tex: string, display: boolean) => MathBox) | null;

export interface MarkdownPdfOptions {
  pageSize: 'a4' | 'letter';
  textSize: 'small' | 'medium' | 'large';
  pageNumbers: boolean;
}

// ---------------------------------------------------------------------------
// The document, as blocks
// ---------------------------------------------------------------------------

type Align = 'left' | 'center' | 'right' | null;

type Block =
  | { kind: 'heading'; level: number; items: Inline[]; slug: string }
  | { kind: 'para'; items: Inline[] }
  | { kind: 'code'; text: string }
  | { kind: 'list'; ordered: boolean; start: number; loose: boolean; items: ListItem[] }
  | { kind: 'quote'; blocks: Block[] }
  | { kind: 'hr' }
  | { kind: 'table'; align: Align[]; header: Inline[][]; rows: Inline[][][] }
  | { kind: 'image'; src: string; alt: string }
  | { kind: 'math'; box: MathBox };

interface ListItem {
  checked: boolean | null;
  blocks: Block[];
}

type Seq = (Inline | { image: string; alt: string })[];

const SAFE_LINK = /^(https?:|mailto:|#)/i;

/** GitHub's heading ids: lower case, punctuation removed, spaces to hyphens. */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

const plain = (items: Inline[]) =>
  items
    .map((i) => ('br' in i ? ' ' : 'box' in i ? i.box.tex : i.text))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

/** Front matter (YAML between "---" lines at the top) is not part of the document; its title names the PDF. */
export function splitFrontMatter(source: string): { body: string; title: string | null } {
  const m = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(source);
  if (!m) return { body: source.replace(/^\uFEFF/, ''), title: null };
  const title = /^title:[ \t]*(.+)$/m.exec(m[1]!)?.[1]?.trim().replace(/^(["'])(.*)\1$/, '$2') ?? null;
  return { body: source.slice(m[0].length), title: title || null };
}

class Reader {
  html = false;
  private slugs = new Map<string, number>();

  constructor(private readonly math: RenderMath = null) {}

  blocks(tokens: Token[]): Block[] {
    const out: Block[] = [];
    for (const t of tokens) out.push(...this.block(t));
    return out;
  }

  private block(t: Token): Block[] {
    switch (t.type) {
      case 'heading': {
        const h = t as Tokens.Heading;
        const items = this.inlineOnly(h.tokens);
        const base = slugify(plain(items));
        const n = this.slugs.get(base) ?? 0;
        this.slugs.set(base, n + 1);
        return [{ kind: 'heading', level: h.depth, items, slug: n ? `${base}-${n}` : base }];
      }
      case 'paragraph':
        return this.paragraphs((t as Tokens.Paragraph).tokens);
      case 'text': {
        // A tight list item's text, which may hold inline tokens.
        const x = t as Tokens.Text;
        return this.paragraphs(x.tokens ?? [{ type: 'text', raw: x.raw, text: x.text } as Tokens.Text]);
      }
      case 'code':
        if (isMathFence(t) && this.math) return [{ kind: 'math', box: this.math(t.text, true) }];
        return [{ kind: 'code', text: (t as Tokens.Code).text.replace(/\t/g, '    ') }];
      case 'math':
        if (isMath(t) && this.math) return [{ kind: 'math', box: this.math(t.text, true) }];
        return [{ kind: 'para', items: [{ text: t.raw.trim(), style: {} }] }];
      case 'blockquote':
        return [{ kind: 'quote', blocks: this.blocks((t as Tokens.Blockquote).tokens) }];
      case 'hr':
        return [{ kind: 'hr' }];
      case 'list': {
        const l = t as Tokens.List;
        return [
          {
            kind: 'list',
            ordered: l.ordered,
            start: typeof l.start === 'number' ? l.start : 1,
            loose: l.loose,
            items: l.items.map((item) => ({
              checked: item.task ? !!item.checked : null,
              blocks: this.blocks(item.tokens.filter((x) => x.type !== 'checkbox')),
            })),
          },
        ];
      }
      case 'table': {
        const tb = t as Tokens.Table;
        return [
          {
            kind: 'table',
            align: tb.align,
            header: tb.header.map((c) => this.inlineOnly(c.tokens)),
            rows: tb.rows.map((r) => r.map((c) => this.inlineOnly(c.tokens))),
          },
        ];
      }
      case 'html':
        return this.htmlBlock((t as Tokens.HTML).text);
      default:
        return []; // space, def (link definitions)
    }
  }

  /** A paragraph, split around the pictures in it: each picture is shown on its own, as is a displayed equation alone in it. */
  private paragraphs(tokens: Token[]): Block[] {
    const out: Block[] = [];
    let items: Inline[] = [];
    const end = () => {
      const shown = items.filter((i) => !('br' in i) && ('box' in i || i.text.trim()));
      if (shown.length && shown.every((i) => 'box' in i && i.box.display)) {
        for (const i of shown) if ('box' in i) out.push({ kind: 'math', box: i.box });
      } else if (shown.length) out.push({ kind: 'para', items });
      items = [];
    };
    for (const x of this.inline(tokens, {})) {
      if ('image' in x) {
        end();
        out.push({ kind: 'image', src: x.image, alt: x.alt });
      } else items.push(x);
    }
    end();
    return out;
  }

  /** Inline content where a picture can't stand alone (headings, table cells): its description. */
  private inlineOnly(tokens: Token[]): Inline[] {
    return this.inline(tokens, {}).map((x) => ('image' in x ? { text: x.alt, style: { italic: true } } : x));
  }

  private inline(tokens: Token[], style: InlineStyle): Seq {
    const out: Seq = [];
    // HTML tags change the style of what follows them, until they are closed.
    const tags: InlineStyle[] = [];
    const now = () => Object.assign({}, style, ...tags) as InlineStyle;
    for (const t of tokens) {
      switch (t.type) {
        case 'text':
        case 'escape': {
          const x = t as Tokens.Text;
          if (x.tokens?.length) out.push(...this.inline(x.tokens, now()));
          else out.push({ text: decodeEntities(x.text), style: now() });
          break;
        }
        case 'strong':
          out.push(...this.inline((t as Tokens.Strong).tokens, { ...now(), bold: true }));
          break;
        case 'em':
          out.push(...this.inline((t as Tokens.Em).tokens, { ...now(), italic: true }));
          break;
        case 'del':
          out.push(...this.inline((t as Tokens.Del).tokens, { ...now(), strike: true }));
          break;
        case 'codespan':
          out.push({ text: decodeEntities((t as Tokens.Codespan).text), style: { ...now(), code: true } });
          break;
        case 'br':
          out.push({ br: true });
          break;
        case 'math':
          if (isMath(t) && this.math) out.push({ box: this.math(t.text, t.display), style: now() });
          else out.push({ text: t.raw, style: now() });
          break;
        case 'link': {
          const l = t as Tokens.Link;
          const href = l.href.trim();
          out.push(...this.inline(l.tokens, SAFE_LINK.test(href) ? { ...now(), link: href } : now()));
          break;
        }
        case 'image': {
          const im = t as Tokens.Image;
          out.push({ image: im.href, alt: decodeEntities(im.text) });
          break;
        }
        case 'html': {
          const raw = (t as Tokens.Tag).text;
          if (/^<!--/.test(raw)) break;
          const tag = /^<(\/?)([a-zA-Z][\w-]*)([^>]*)>/.exec(raw);
          if (!tag) break;
          const [, close, nameRaw, attrs] = tag;
          const name = nameRaw!.toLowerCase();
          if (name === 'br') out.push({ br: true });
          else if (name === 'img') {
            const src = attr(attrs!, 'src');
            if (src) out.push({ image: src, alt: attr(attrs!, 'alt') ?? '' });
          } else {
            const change: InlineStyle | null =
              name === 'b' || name === 'strong'
                ? { bold: true }
                : name === 'i' || name === 'em'
                  ? { italic: true }
                  : name === 'code' || name === 'kbd' || name === 'samp' || name === 'tt'
                    ? { code: true }
                    : name === 's' || name === 'del' || name === 'strike'
                      ? { strike: true }
                      : name === 'a'
                        ? (() => {
                            const href = attr(attrs!, 'href');
                            return href && SAFE_LINK.test(href) ? { link: href } : {};
                          })()
                        : null;
            if (change) {
              if (close) tags.pop();
              else tags.push(change);
            }
          }
          break;
        }
        default:
          if ('tokens' in t && Array.isArray(t.tokens)) out.push(...this.inline(t.tokens, now()));
          else if ('text' in t && typeof t.text === 'string') out.push({ text: decodeEntities(t.text), style: now() });
      }
    }
    return out;
  }

  /** An HTML block: its pictures, and its text as paragraphs. */
  private htmlBlock(html: string): Block[] {
    const out: Block[] = [];
    const cleaned = html.replace(/<!--[\s\S]*?-->/g, '');
    // Pictures and text in the order they come.
    const parts = cleaned.split(/(<img\b[^>]*>)/i);
    for (const part of parts) {
      if (/^<img\b/i.test(part)) {
        const src = attr(part, 'src');
        if (src) out.push({ kind: 'image', src, alt: attr(part, 'alt') ?? '' });
        continue;
      }
      const paragraphs = part
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|pre|summary|details|section|article|table)>/gi, '\n\n')
        .replace(/<[^>]+>/g, '')
        .split(/\n\s*\n/);
      for (const p of paragraphs) {
        const text = decodeEntities(p).replace(/[ \t]+/g, ' ').trim();
        if (!text) continue;
        this.html = true;
        const items: Inline[] = [];
        text.split('\n').forEach((line, i) => {
          if (i) items.push({ br: true });
          items.push({ text: line.trim(), style: {} });
        });
        out.push({ kind: 'para', items });
      }
    }
    return out;
  }
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? '') : null;
}

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------

/** Finds the file a picture's address names: by its path, then by its file name, ignoring case. */
export function findImage(src: string, images: StudioFile[]): StudioFile | null {
  let path = src.split(/[?#]/)[0]!;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep it as written.
  }
  path = path.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '').toLowerCase();
  const base = path.split('/').pop()!;
  return images.find((f) => f.name.toLowerCase() === path) ?? images.find((f) => f.name.toLowerCase().split('/').pop() === base) ?? null;
}

const DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp|bmp|avif);base64,([A-Za-z0-9+/=\s]+)$/i;

function dataImage(src: string): StudioFile | null {
  const m = DATA_IMAGE.exec(src.trim());
  if (!m) return null;
  const bin = atob(m[2]!.replace(/\s/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const kind = m[1]!.toLowerCase().replace('jpg', 'jpeg') as StudioFile['kind'];
  return { name: `picture.${m[1]}`, kind, blob: new Blob([bytes]) };
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

const INK = rgb(0x1f / 255, 0x23 / 255, 0x28 / 255);
const MUTED = rgb(0x59 / 255, 0x63 / 255, 0x6e / 255);
const LINK = rgb(0x09 / 255, 0x69 / 255, 0xda / 255);
const RULE = rgb(0xd0 / 255, 0xd7 / 255, 0xde / 255);
const CODE_BG = rgb(0xf6 / 255, 0xf8 / 255, 0xfa / 255);
const INLINE_CODE_BG = rgb(0xef / 255, 0xf1 / 255, 0xf3 / 255);

const MM = 72 / 25.4;
const MARGIN = 20 * MM;
const BASE_SIZE = { small: 10, medium: 11, large: 12.5 } as const;
const HEADING_SCALE = [2, 1.6, 1.3, 1.15, 1, 0.9];
const LINE = 1.5;

interface Heading {
  title: string;
  level: number;
  page: PDFRef;
  y: number;
}

interface PendingLink {
  page: PDFPage;
  rect: [number, number, number, number];
  target: string;
}

class Layout {
  private pages: PDFPage[] = [];
  private page!: PDFPage;
  private y = 0;
  private gap = 0;
  private readonly width: number;
  private readonly height: number;
  readonly headings: Heading[] = [];
  readonly anchors = new Map<string, { page: PDFRef; y: number }>();
  readonly links: PendingLink[] = [];
  missingImages = new Set<string>();
  webImages = 0;
  /** Set to null to learn where the next line's baseline is (a list item's marker goes there). */
  private firstBaseline: { page: PDFPage; y: number } | null | undefined;

  constructor(
    private readonly doc: PDFDocument,
    private readonly fonts: Fonts,
    private readonly base: number,
    size: readonly [number, number],
    private readonly images: Map<string, Embedded | null>,
  ) {
    [this.width, this.height] = size;
    this.newPage();
  }

  private get top() {
    return this.height - MARGIN;
  }
  private get bottom() {
    return MARGIN;
  }
  get contentWidth() {
    return this.width - 2 * MARGIN;
  }

  private newPage() {
    this.page = this.doc.addPage([this.width, this.height]);
    this.pages.push(this.page);
    this.y = this.top;
  }

  /** Start a new page unless `h` points fit (or the page is still empty). */
  private need(h: number) {
    if (this.y - h < this.bottom && this.y < this.top - 0.01) this.newPage();
  }

  /** Put the space owed after the last block, unless at the top of a page. */
  private spaceBefore(min = 0) {
    const gap = Math.max(this.gap, min);
    if (this.y < this.top - 0.01) this.y -= gap;
    this.gap = 0;
  }

  private where() {
    return { index: this.pages.length - 1, y: this.y };
  }

  // --- Text ---------------------------------------------------------------

  private lines(items: Inline[], width: number, size: number): Line[] {
    return breakLines(items, width, size, this.fonts);
  }

  /** Draw a line whose box starts at `top`. */
  private drawLine(line: Line, x: number, top: number, size: number, color: RGB) {
    const lh = size * LINE;
    const baseline = top - extents(line, size).above - lh / 2 - size * 0.3;
    if (this.firstBaseline === null) this.firstBaseline = { page: this.page, y: baseline };
    for (const p of line.pieces) {
      if (p.style.code && p.text.trim()) {
        this.page.drawRectangle({ x: x + p.x - 1.5, y: baseline - size * 0.28, width: p.width + 3, height: size * 1.22, color: INLINE_CODE_BG });
      }
    }
    for (const p of line.pieces) {
      const c = p.style.link ? LINK : color;
      if (p.box) {
        drawMath(this.page, p.box, x + p.x, baseline, size, c, this.fonts);
        continue;
      }
      this.page.drawText(p.text, { x: x + p.x, y: baseline, size, font: this.fonts.font(p.face), color: c });
      if (p.style.strike) {
        this.page.drawLine({ start: { x: x + p.x, y: baseline + size * 0.3 }, end: { x: x + p.x + p.width, y: baseline + size * 0.3 }, thickness: size / 16, color: c });
      }
      if (p.style.link && p.text.trim()) {
        this.links.push({ page: this.page, rect: [x + p.x, baseline - size * 0.28, x + p.x + p.width, baseline + size * 0.94], target: p.style.link });
      }
    }
  }

  /** Lay out and draw inline content, line by line, breaking pages as needed. Returns the lines drawn. */
  private text(items: Inline[], x: number, width: number, size: number, color: RGB = INK, align: Align = null): Line[] {
    const lines = this.lines(items, width, size);
    for (const line of lines) {
      const h = lineHeight(line, size);
      this.need(h);
      const dx = align === 'right' ? width - line.width : align === 'center' ? (width - line.width) / 2 : 0;
      this.drawLine(line, x + dx, this.y, size, color);
      this.y -= h;
    }
    return lines;
  }

  // --- Blocks -------------------------------------------------------------

  blocks(blocks: Block[], x: number, width: number, tight = false) {
    for (const b of blocks) this.block(b, x, width, tight);
  }

  private block(b: Block, x: number, width: number, tight: boolean) {
    const base = this.base;
    switch (b.kind) {
      case 'heading': {
        const size = base * HEADING_SCALE[b.level - 1]!;
        this.spaceBefore(base * (b.level <= 2 ? 1.5 : 1.2));
        // Keep a heading with the start of what follows it.
        this.need(size * LINE + base * LINE * 2);
        const at = { page: this.page.ref, y: this.y };
        const styled = b.items.map((i) => ('br' in i ? i : { ...i, style: { ...i.style, bold: true } }));
        this.text(styled, x, width, size);
        this.headings.push({ title: plain(b.items) || '—', level: b.level, ...at });
        if (b.slug && !this.anchors.has(b.slug)) this.anchors.set(b.slug, at);
        if (b.level <= 2) {
          this.y -= base * 0.2;
          this.page.drawLine({ start: { x, y: this.y }, end: { x: x + width, y: this.y }, thickness: 0.6, color: RULE });
        }
        this.gap = base * 0.6;
        return;
      }
      case 'para':
        this.spaceBefore();
        this.text(b.items, x, width, base);
        this.gap = tight ? base * 0.25 : base * 0.75;
        return;
      case 'code':
        this.spaceBefore();
        this.code(b.text, x, width);
        this.gap = base * 0.75;
        return;
      case 'hr':
        this.spaceBefore(base * 0.75);
        this.need(base);
        this.y -= base * 0.5;
        this.page.drawLine({ start: { x, y: this.y }, end: { x: x + width, y: this.y }, thickness: 1.5, color: RULE });
        this.gap = base * 1.25;
        return;
      case 'quote': {
        this.spaceBefore();
        const start = this.where();
        const inset = base + 3;
        this.blocks(b.blocks, x + inset, width - inset, false);
        this.bar(start, this.where(), x);
        this.gap = base * 0.75;
        return;
      }
      case 'list':
        this.list(b, x, width);
        return;
      case 'table':
        this.spaceBefore();
        this.table(b, x, width);
        this.gap = base * 0.75;
        return;
      case 'image':
        this.spaceBefore();
        this.image(b, x, width);
        this.gap = base * 0.75;
        return;
      case 'math':
        this.spaceBefore();
        this.displayMath(b.box, x, width);
        this.gap = base * 0.75;
        return;
    }
  }

  /** A quote's bar, from where it started to where it ended, on each page in between. */
  private bar(start: { index: number; y: number }, end: { index: number; y: number }, x: number) {
    for (let i = start.index; i <= end.index; i++) {
      const top = i === start.index ? start.y : this.top;
      const bottom = i === end.index ? end.y : this.bottom;
      if (top - bottom > 0.5) this.pages[i]!.drawRectangle({ x, y: bottom, width: 3, height: top - bottom, color: RULE });
    }
  }

  private code(text: string, x: number, width: number) {
    const size = this.base * 0.85;
    const lh = size * 1.45;
    const pad = this.base * 0.7;
    const inner = width - 2 * pad;
    // Spaces are kept as written; a line wider than the block wraps between characters.
    const lines: { text: string; face: Face; x: number }[][] = [];
    for (const src of text.replace(/\n$/, '').split('\n')) {
      let line: { text: string; face: Face; x: number }[] = [];
      let lx = 0;
      for (const s of this.fonts.shape(src, { code: true })) {
        for (const ch of s.text) {
          const w = this.fonts.width(ch, s.face, size);
          if (lx + w > inner && lx > 0) {
            lines.push(line);
            line = [];
            lx = 0;
          }
          const last = line.at(-1);
          if (last && last.face === s.face) last.text += ch;
          else line.push({ text: ch, face: s.face, x: lx });
          lx += w;
        }
      }
      lines.push(line);
    }
    let i = 0;
    while (i < lines.length) {
      const first = i === 0;
      this.need((first ? pad : 0) + lh + (lines.length === 1 ? pad : 0));
      const room = this.y - this.bottom - (first ? pad : 0);
      let n = Math.max(1, Math.floor((room - pad) / lh));
      if (i + n < lines.length) n = Math.max(1, Math.floor(room / lh));
      n = Math.min(n, lines.length - i);
      const last = i + n === lines.length;
      const h = (first ? pad : 0) + n * lh + (last ? pad : 0);
      this.page.drawRectangle({ x, y: this.y - h, width, height: h, color: CODE_BG });
      let top = this.y - (first ? pad : 0);
      for (const line of lines.slice(i, i + n)) {
        const baseline = top - lh / 2 - size * 0.3;
        for (const p of line) this.page.drawText(p.text, { x: x + pad + p.x, y: baseline, size, font: this.fonts.font(p.face), color: INK });
        top -= lh;
      }
      this.y -= h;
      i += n;
      if (!last) this.newPage();
    }
  }

  private list(b: Extract<Block, { kind: 'list' }>, x: number, width: number) {
    const base = this.base;
    const indent = base * 1.8;
    b.items.forEach((item, n) => {
      this.spaceBefore(n === 0 ? 0 : b.loose ? base * 0.5 : 0);
      this.need(base * LINE);
      // The marker goes on the item's first line, which a tall equation may push down.
      const fallback = { page: this.page, y: this.y - (base * LINE) / 2 - base * 0.3 };
      const outer = this.firstBaseline;
      this.firstBaseline = null;
      this.blocks(item.blocks, x + indent, width - indent, !b.loose);
      const { page, y: baseline } = this.firstBaseline ?? fallback;
      this.firstBaseline = outer === null ? (this.firstBaseline ?? fallback) : outer;
      if (item.checked !== null) {
        const s = base * 0.8;
        const bx = x + indent - s - base * 0.45;
        const by = baseline - base * 0.08;
        page.drawRectangle({ x: bx, y: by, width: s, height: s, borderColor: MUTED, borderWidth: 0.8 });
        if (item.checked) {
          page.drawLine({ start: { x: bx + s * 0.2, y: by + s * 0.5 }, end: { x: bx + s * 0.42, y: by + s * 0.25 }, thickness: 1.1, color: INK });
          page.drawLine({ start: { x: bx + s * 0.42, y: by + s * 0.25 }, end: { x: bx + s * 0.82, y: by + s * 0.78 }, thickness: 1.1, color: INK });
        }
      } else {
        const marker = b.ordered ? `${b.start + n}.` : '•';
        const font = this.fonts.font('sans');
        const w = font.widthOfTextAtSize(marker, base);
        page.drawText(marker, { x: x + indent - w - base * 0.45, y: baseline, size: base, font, color: INK });
      }
    });
    this.gap = Math.max(this.gap, base * 0.75);
  }

  private table(b: Extract<Block, { kind: 'table' }>, x: number, width: number) {
    const size = this.base * 0.95;
    const padX = this.base * 0.5;
    const padY = this.base * 0.3;
    const cols = b.header.length;
    const rows = [b.header, ...b.rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? []))];
    // Each column's narrowest (its longest word) and natural (one line) width.
    const min = Array<number>(cols).fill(0);
    const max = Array<number>(cols).fill(0);
    rows.forEach((row, ri) =>
      row.forEach((cell, ci) => {
        const items = ri === 0 ? bold(cell) : cell;
        const one = this.lines(items, Infinity, size)[0]!;
        max[ci] = Math.max(max[ci]!, one.width + 2 * padX);
        // A very long word (a web address) may still be broken, rather than squeeze every other column.
        min[ci] = Math.max(min[ci]!, Math.min(longestWord(items, size, this.fonts) + 2 * padX, width * 0.5));
      }),
    );
    const sumMax = max.reduce((a, c) => a + c, 0);
    const sumMin = min.reduce((a, c) => a + c, 0);
    let widths: number[];
    if (sumMax <= width) widths = max;
    else if (sumMin >= width) widths = min.map((m) => (m / sumMin) * width);
    else widths = min.map((m, i) => m + ((max[i]! - m) / (sumMax - sumMin)) * (width - sumMin));

    const lh = size * LINE;
    const layoutRow = (row: Inline[][], header: boolean) => {
      const cells = row.map((cell, ci) => this.lines(header ? bold(cell) : cell, widths[ci]! - 2 * padX, size));
      return { cells, height: Math.max(...cells.map((c) => c.reduce((n, l) => n + lineHeight(l, size), 0))) + 2 * padY };
    };
    const header = layoutRow(b.header, true);
    const drawRow = (r: { cells: Line[][]; height: number }, isHeader: boolean) => {
      let cx = x;
      if (isHeader) this.page.drawRectangle({ x, y: this.y - r.height, width: widths.reduce((a, c) => a + c, 0), height: r.height, color: CODE_BG });
      r.cells.forEach((lines, ci) => {
        const w = widths[ci]!;
        let top = this.y - padY;
        const align = b.align[ci] ?? null;
        for (const line of lines) {
          const dx = align === 'right' ? w - 2 * padX - line.width : align === 'center' ? (w - 2 * padX - line.width) / 2 : 0;
          this.drawLine(line, cx + padX + dx, top, size, INK);
          top -= lineHeight(line, size);
        }
        this.page.drawRectangle({ x: cx, y: this.y - r.height, width: w, height: r.height, borderColor: RULE, borderWidth: 0.6 });
        cx += w;
      });
      this.y -= r.height;
    };
    this.need(header.height + lh + 2 * padY);
    drawRow(header, true);
    for (const row of b.rows) {
      const r = layoutRow(row.length < cols ? [...row, ...Array.from({ length: cols - row.length }, () => [])] : row, false);
      if (this.y - r.height < this.bottom) {
        this.newPage();
        drawRow(header, true); // The header again, on each page the table continues on.
      }
      drawRow(r, false);
    }
  }

  /** An equation on its own, centred (a numbered one across the text, its number at the right), made smaller if it is wider than the text. */
  private displayMath(shown: MathBox, x: number, width: number) {
    let box = shown;
    if (box.fill && box.width * this.base < width) box = { ...box, ...box.fill(width / this.base) };
    const size = Math.min(this.base, box.width > 0 ? width / box.width : this.base);
    const pad = this.base * 0.35;
    const h = (box.height + box.depth) * size + 2 * pad;
    this.need(h);
    const baseline = this.y - pad - box.height * size;
    if (this.firstBaseline === null) this.firstBaseline = { page: this.page, y: baseline };
    drawMath(this.page, box, x + (width - box.width * size) / 2, baseline, size, INK, this.fonts);
    this.y -= h;
  }

  private image(b: Extract<Block, { kind: 'image' }>, x: number, width: number) {
    const embedded = this.images.get(b.src);
    if (!embedded) {
      if (/^https?:/i.test(b.src)) this.webImages++;
      else if (!/^data:/i.test(b.src)) this.missingImages.add(b.src);
      // In its place, its description, as a browser shows it.
      const label = b.alt || b.src.split(/[?#]/)[0]!.split('/').pop() || b.src;
      this.text([{ text: `[${label}]`, style: { italic: true } }], x, width, this.base, MUTED);
      return;
    }
    const swap = swapsAxes(embedded.orientation);
    let w = (swap ? embedded.height : embedded.width) * POINTS_PER_PIXEL;
    let h = (swap ? embedded.width : embedded.height) * POINTS_PER_PIXEL;
    const maxH = this.top - this.bottom;
    const scale = Math.min(1, width / w, maxH / h);
    w *= scale;
    h *= scale;
    this.need(h);
    const name = this.page.node.newXObject('Image', embedded.image.ref);
    this.page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...boxMatrix(embedded.orientation, { x, y: this.y - h, w, h })), drawObject(name), popGraphicsState());
    this.y -= h;
  }

  // --- Finishing ------------------------------------------------------------

  pageNumbers() {
    const font = this.fonts.font('sans');
    const size = this.base * 0.8;
    this.pages.forEach((page, i) => {
      const label = `${i + 1} / ${this.pages.length}`;
      page.drawText(label, { x: (this.width - font.widthOfTextAtSize(label, size)) / 2, y: MARGIN / 2, size, font, color: MUTED });
    });
  }

  /** Link annotations: web addresses open in a browser, "#heading" goes to the heading. */
  addLinks() {
    const ctx = this.doc.context;
    for (const l of this.links) {
      let action;
      if (l.target.startsWith('#')) {
        let slug = l.target.slice(1);
        try {
          slug = decodeURIComponent(slug);
        } catch {
          // As written.
        }
        const at = this.anchors.get(slug.toLowerCase());
        if (!at) continue;
        action = { Dest: [at.page, PDFName.of('XYZ'), PDFNull, PDFNumber.of(at.y), PDFNull] };
      } else action = { A: { Type: 'Action', S: 'URI', URI: PDFString.of(encodeURI(decodeURISafe(l.target))) } };
      const annot = ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: l.rect.map((n) => Math.round(n * 100) / 100), Border: [0, 0, 0], ...action });
      l.page.node.addAnnot(ctx.register(annot));
    }
  }

  /** A bookmark for each heading, nested by level. */
  addOutline() {
    if (!this.headings.length) return;
    const ctx = this.doc.context;
    interface Node {
      h: Heading | null;
      ref: PDFRef;
      children: Node[];
    }
    const root: Node = { h: null, ref: ctx.nextRef(), children: [] };
    const stack: Node[] = [root];
    for (const h of this.headings) {
      while (stack.length > 1 && stack.at(-1)!.h!.level >= h.level) stack.pop();
      const node: Node = { h, ref: ctx.nextRef(), children: [] };
      stack.at(-1)!.children.push(node);
      stack.push(node);
    }
    const count = (n: Node): number => n.children.reduce((s, c) => s + 1 + count(c), 0);
    const write = (n: Node, parent: Node | null, prev: Node | null, next: Node | null) => {
      const dict = ctx.obj({});
      if (n.h) {
        dict.set(PDFName.of('Title'), PDFHexString.fromText(n.h.title));
        dict.set(PDFName.of('Parent'), parent!.ref);
        if (prev) dict.set(PDFName.of('Prev'), prev.ref);
        if (next) dict.set(PDFName.of('Next'), next.ref);
        dict.set(PDFName.of('Dest'), ctx.obj([n.h.page, PDFName.of('XYZ'), PDFNull, PDFNumber.of(n.h.y), PDFNull]));
      } else dict.set(PDFName.of('Type'), PDFName.of('Outlines'));
      if (n.children.length) {
        dict.set(PDFName.of('First'), n.children[0]!.ref);
        dict.set(PDFName.of('Last'), n.children.at(-1)!.ref);
        dict.set(PDFName.of('Count'), PDFNumber.of(count(n)));
      }
      ctx.assign(n.ref, dict);
      n.children.forEach((c, i) => write(c, n, n.children[i - 1] ?? null, n.children[i + 1] ?? null));
    };
    write(root, null, null, null);
    this.doc.catalog.set(PDFName.of('Outlines'), root.ref);
  }
}

const bold = (items: Inline[]): Inline[] => items.map((i) => ('br' in i ? i : { ...i, style: { ...i.style, bold: true } }));

/** How far a line's equations reach above and below what a line of text leaves room for, in points. */
function extents(line: Line, size: number): { above: number; below: number } {
  let above = 0;
  let below = 0;
  for (const p of line.pieces) {
    if (!p.box) continue;
    above = Math.max(above, (p.box.height - 0.95) * size);
    below = Math.max(below, (p.box.depth - 0.4) * size);
  }
  return { above, below };
}

const lineHeight = (line: Line, size: number) => {
  const { above, below } = extents(line, size);
  return size * LINE + above + below;
};

function decodeURISafe(s: string): string {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
}

/** Every piece of text in the document, with its style, for choosing fonts. */
function* texts(blocks: Block[], shown: (src: string) => boolean): Generator<{ text: string; style: TextStyle }> {
  const items = function* (list: Inline[], extra: TextStyle = {}) {
    for (const i of list) {
      if ('box' in i) for (const text of mathTexts(i.box)) yield { text, style: {} };
      else if (!('br' in i)) yield { text: i.text, style: { ...i.style, ...extra } };
    }
  };
  for (const b of blocks) {
    if (b.kind === 'heading') yield* items(b.items, { bold: true });
    else if (b.kind === 'para') yield* items(b.items);
    else if (b.kind === 'code') yield { text: b.text, style: { code: true } };
    else if (b.kind === 'quote') yield* texts(b.blocks, shown);
    else if (b.kind === 'list') for (const item of b.items) yield* texts(item.blocks, shown);
    else if (b.kind === 'table') {
      for (const c of b.header) yield* items(c, { bold: true });
      for (const r of b.rows) for (const c of r) yield* items(c);
    } else if (b.kind === 'image' && !shown(b.src)) yield { text: `[${b.alt || b.src}]`, style: { italic: true } };
    else if (b.kind === 'math') for (const text of mathTexts(b.box)) yield { text, style: {} };
  }
}

function* imageSources(blocks: Block[]): Generator<string> {
  for (const b of blocks) {
    if (b.kind === 'image') yield b.src;
    else if (b.kind === 'quote') yield* imageSources(b.blocks);
    else if (b.kind === 'list') for (const item of b.items) yield* imageSources(item.blocks);
  }
}

export interface MarkdownPdfResult {
  bytes: Uint8Array;
  /** Files of pictures the document showed. */
  used: Set<StudioFile>;
}

/** Turn one Markdown document into a PDF. Warnings name `fileName`. */
export async function markdownToPdf(
  source: string,
  fileName: string,
  opts: MarkdownPdfOptions,
  images: StudioFile[],
  loadFont: FontLoader,
  warn: (message: string) => void,
): Promise<MarkdownPdfResult> {
  const { body, title } = splitFrontMatter(source);
  const tokens = markdown.lexer(body);
  const math = hasMath(tokens) ? (await import('./math')).mathRenderer() : null;
  const reader = new Reader(math ? (tex, display) => math.render(tex, display) : null);
  const blocks = reader.blocks(tokens);

  const doc = await PDFDocument.create({ updateMetadata: false });

  const used = new Set<StudioFile>();
  const embedded = new Map<string, Embedded | null>();
  const byFile = new Map<StudioFile, Embedded | null>();
  for (const src of imageSources(blocks)) {
    if (embedded.has(src)) continue;
    const file = /^data:/i.test(src) ? dataImage(src) : /^https?:/i.test(src) ? null : findImage(src, images);
    let image: Embedded | null = null;
    if (file && byFile.has(file)) image = byFile.get(file)!;
    else if (file) {
      try {
        image = await embedImage(doc, file);
        if (!/^data:/i.test(src)) used.add(file);
      } catch {
        warn(tm('tools.code.markdownPdf.imageUnreadable', 'The picture "{{name}}" could not be read, so its description is shown instead.', { name: file.name }));
      }
      // The same picture under two names (img/a.png, a.png) is stored once.
      byFile.set(file, image);
    }
    embedded.set(src, image);
  }

  // After the pictures: a missing one's description is the only italic text some documents have.
  const fonts = new Fonts(doc, loadFont);
  await fonts.prepare(texts(blocks, (src) => !!embedded.get(src)));

  const layout = new Layout(doc, fonts, BASE_SIZE[opts.textSize], PAGE_SIZES[opts.pageSize], embedded);
  layout.blocks(blocks, MARGIN, layout.contentWidth);
  if (opts.pageNumbers) layout.pageNumbers();
  layout.addLinks();
  layout.addOutline();

  const firstH1 = layout.headings.find((h) => h.level === 1)?.title;
  doc.setTitle(title ?? firstH1 ?? fileName.replace(/\.[^.]+$/, ''), { showInWindowTitleBar: true });
  doc.setCreator('Unsent');
  doc.setProducer('Unsent (pdf-lib)');
  const now = new Date();
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  if (layout.missingImages.size) {
    warn(
      tmn(
        'tools.code.markdownPdf.missingImages',
        '"{{fileName}}" shows a picture that wasn’t added: {{names}}. Add it with the Markdown file to include it.',
        '"{{fileName}}" shows pictures that weren’t added: {{names}}. Add them with the Markdown file to include them.',
        layout.missingImages.size,
        { fileName, names: [...layout.missingImages].join(', ') },
      ),
    );
  }
  if (layout.webImages) {
    warn(
      tmn(
        'tools.code.markdownPdf.webImages',
        '"{{fileName}}" shows a picture from the web, which is not downloaded: only files you add are used.',
        '"{{fileName}}" shows {{count}} pictures from the web, which are not downloaded: only files you add are used.',
        layout.webImages,
        { fileName },
      ),
    );
  }
  if (fonts.missing.size) {
    warn(
      tm('tools.code.markdownPdf.missingCharacters', 'Some characters in "{{fileName}}" are not in the fonts available and appear as "?": {{characters}}', {
        fileName,
        characters: [...fonts.missing].slice(0, 12).join(' '),
      }),
    );
  }
  if (math?.errors.length) {
    warn(
      tmn(
        'tools.code.markdownPdf.mathErrors',
        'An equation in "{{fileName}}" could not be read, so it is shown in red as written: {{error}}',
        '{{count}} equations in "{{fileName}}" could not be read, so they are shown in red as written. The first: {{error}}',
        math.errors.length,
        { fileName, error: math.errors[0]! },
      ),
    );
  }
  if (reader.html) warn(tm('tools.code.markdownPdf.html', 'HTML in "{{fileName}}" is shown as plain text.', { fileName }));

  return { bytes: await doc.save(), used };
}
