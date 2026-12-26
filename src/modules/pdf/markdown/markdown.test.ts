import { readFileSync } from 'node:fs';
import fontkit from '@pdf-lib/fontkit';
import { Marked } from 'marked';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { executeInline } from '../../../core/executor';
import { defaultParams } from '../../../core/params';
import type { ParamValues, StudioFile } from '../../../core/types';
import { createRegistry } from '../..';
import { extractText } from '../text';
import { decodeEntities } from './entities';
import { FONT_FILES } from './fontFiles';
import type { FontLoader } from './fonts';
import { breakLines, type Inline, type Measurer } from './lines';
import { hasMath, isMath, isMathFence, mathExtension } from './mathSyntax';
import { findImage, slugify, splitFrontMatter } from './render';
import { useFontLoader } from './run';
import { svgPathOperators } from './svgPath';
import { padGlyphs } from './ttf';

const nodeFonts: FontLoader = async (f) => new Uint8Array(readFileSync(`node_modules/${f.source}`));
beforeAll(() => useFontLoader(nodeFonts));

const registry = createRegistry();
const signal = new AbortController().signal;
const run = (inputs: StudioFile[], params: ParamValues = {}) =>
  executeInline(registry, 'pdf.from-markdown', inputs, { ...defaultParams(registry.require('pdf.from-markdown').params), ...params }, signal);

const md = (name: string, text: string): StudioFile => ({ name, kind: 'markdown', blob: new Blob([text]) });
const bytesOf = async (f: StudioFile) => new Uint8Array(await f.blob.arrayBuffer());
const pdfjsData = { base: `${process.cwd()}/node_modules/pdfjs-dist/`, fetch: false };
const textOf = async (f: StudioFile) => (await extractText(await bytesOf(f), f.name, { pages: '', layout: 'lines', pageBreaks: 'blank', data: pdfjsData }, signal)).text;

/** A PNG of w×h pixels, made by hand (one colour, uncompressed deflate). */
function png(w: number, h: number): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Uint8Array) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const v = new DataView(out.buffer);
    v.setUint32(0, data.length);
    out.set([...type].map((c) => c.charCodeAt(0)), 4);
    out.set(data, 8);
    v.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, w);
  new DataView(ihdr.buffer).setUint32(4, h);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const raw = new Uint8Array(h * (1 + w * 3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([200, 40, 40], y * (1 + w * 3) + 1 + x * 3);
  // Stored (uncompressed) deflate blocks inside a zlib wrapper.
  const blocks: number[] = [0x78, 0x01];
  for (let i = 0; i < raw.length; i += 65535) {
    const part = raw.subarray(i, i + 65535);
    const last = i + 65535 >= raw.length ? 1 : 0;
    blocks.push(last, part.length & 0xff, part.length >> 8, ~part.length & 0xff, (~part.length >> 8) & 0xff, ...part);
  }
  let a = 1;
  let b = 0;
  for (const x of raw) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  blocks.push(b >> 8, b & 0xff, a >> 8, a & 0xff);
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array(blocks)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

describe('pieces', () => {
  it('decodes HTML character references', () => {
    expect(decodeEntities('&copy; &amp; &#8212; &#x1F600; &nosuch;')).toBe('© & — 😀 &nosuch;');
  });

  it('makes heading ids as GitHub does', () => {
    expect(slugify('Hello, World!')).toBe('hello-world');
    expect(slugify('Step 2: Install & run')).toBe('step-2-install--run');
    expect(slugify('日本語の見出し')).toBe('日本語の見出し');
  });

  it('separates front matter and reads its title', () => {
    expect(splitFrontMatter('---\ntitle: "My notes"\ntags: [a]\n---\n# Body\n')).toEqual({ body: '# Body\n', title: 'My notes' });
    expect(splitFrontMatter('# No front matter\n---\n')).toEqual({ body: '# No front matter\n---\n', title: null });
  });

  it('finds a picture by its path, then by its file name, ignoring case', () => {
    const files = ['images/Logo.png', 'other/logo.png', 'photo.jpg'].map((name) => ({ name, kind: 'png', blob: new Blob() }) as StudioFile);
    expect(findImage('./images/logo.png', files)?.name).toBe('images/Logo.png');
    expect(findImage('assets/photo.jpg?raw=1', files)?.name).toBe('photo.jpg');
    expect(findImage('my%20picture.png', files)).toBeNull();
  });
});

describe('line breaking', () => {
  // Every character 10 points wide.
  const m: Measurer = { shape: (text) => [{ text, face: 'sans' }], width: (text) => [...text].length * 10 };
  const lines = (items: Inline[], width: number) => breakLines(items, width, 10, m).map((l) => l.pieces.map((p) => p.text).join(''));

  it('breaks at spaces, and between characters only for a word longer than the line', () => {
    expect(lines([{ text: 'aaa bbb ccc', style: {} }], 75)).toEqual(['aaa bbb', 'ccc']);
    expect(lines([{ text: 'abcdefghij', style: {} }], 40)).toEqual(['abcd', 'efgh', 'ij']);
  });

  it('keeps hard line breaks', () => {
    expect(lines([{ text: 'one', style: {} }, { br: true }, { text: 'two', style: {} }], 200)).toEqual(['one', 'two']);
  });

  it('breaks between Japanese characters, but never before closing or after opening punctuation', () => {
    // Six characters fit: "あいうえお。" must not leave "。" to start the next line.
    expect(lines([{ text: 'あいうえおか。きく', style: {} }], 60)).toEqual(['あいうえお', 'か。きく']);
    expect(lines([{ text: 'あいうえお「かき」', style: {} }], 60)).toEqual(['あいうえお', '「かき」']);
  });
});

describe('padGlyphs', () => {
  it('pads every outline to four bytes and keeps them the same', () => {
    const src = new Uint8Array(readFileSync(`node_modules/${FONT_FILES.sans.source}`));
    const out = padGlyphs(src);
    expect(out).not.toBe(src);
    const a = fontkit.create(src as Buffer);
    const b = fontkit.create(out as Buffer) as unknown as { loca: { offsets: number[] } } & typeof a;
    expect(b.loca.offsets.every((o) => o % 4 === 0)).toBe(true);
    for (const ch of 'Project 1/2 Ж ạ') {
      const cp = ch.codePointAt(0)!;
      expect(b.glyphForCodePoint(cp).path.toSVG()).toBe(a.glyphForCodePoint(cp).path.toSVG());
    }
  });
});

/** The fonts embedded in a PDF, parsed. */
async function embeddedFonts(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  const fonts: ReturnType<typeof fontkit.create>[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict) || obj.get(PDFName.of('Type'))?.toString() !== '/FontDescriptor') continue;
    const file = obj.lookup(PDFName.of('FontFile2'));
    if (file instanceof PDFRawStream) fonts.push(fontkit.create(Buffer.from(decodePDFRawStream(file).decode())));
  }
  return { doc, fonts };
}

describe('pdf.from-markdown', () => {
  it('turns Markdown into a PDF with its text in reading order', async () => {
    const source = [
      '---',
      'title: Release notes',
      '---',
      '# Release notes',
      '',
      'Some **bold** and *italic* text, `code`, and a [link](https://example.com/page).',
      '',
      '## Changes',
      '',
      '- First change',
      '- [x] Done task',
      '',
      '| Item | Price |',
      '|------|------:|',
      '| Apple | $1.00 |',
      '',
      '```',
      'const x = 1;',
      '```',
      '',
      '> A quote.',
    ].join('\n');
    const { outputs, warnings } = await run([md('notes/CHANGES.md', source)]);
    expect(warnings).toEqual([]);
    expect(outputs.map((o) => [o.name, o.kind])).toEqual([['notes/CHANGES.pdf', 'pdf']]);
    const text = await textOf(outputs[0]!);
    for (const part of ['Release notes', 'Some bold and italic text, code, and a link.', 'Changes', 'First change', 'Done task', 'Item Price', 'Apple $1.00', 'const x = 1;', 'A quote.']) {
      expect(text).toContain(part);
    }
    expect(text.indexOf('Release notes')).toBeLessThan(text.indexOf('A quote.'));
    expect(text).not.toContain('title:');

    const doc = await PDFDocument.load(await bytesOf(outputs[0]!));
    expect(doc.getTitle()).toBe('Release notes');
    // The link is clickable.
    const annots = doc.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray);
    const uris = annots.asArray().map((ref) => doc.context.lookup(ref, PDFDict).lookup(PDFName.of('A'), PDFDict).lookup(PDFName.of('URI'), PDFString).asString());
    expect(uris).toEqual(['https://example.com/page']);
    // A bookmark for each heading, nested.
    const outlines = doc.catalog.lookup(PDFName.of('Outlines'), PDFDict);
    const first = outlines.lookup(PDFName.of('First'), PDFDict);
    expect(first.lookup(PDFName.of('Title'))!.toString()).toContain('FEFF'); // UTF-16 text string
    expect(first.lookup(PDFName.of('First'), PDFDict)).toBeDefined();
  });

  it('keeps every letter’s outline in the embedded fonts', async () => {
    // fontkit's subsets lost letters whose outlines have odd lengths (see ttf.ts).
    const { outputs } = await run([md('a.md', '# Project notes\n\nPlain text, *italic*, **bold** and `mono` 1 / 2.')]);
    const { fonts } = await embeddedFonts(await bytesOf(outputs[0]!));
    expect(fonts.length).toBeGreaterThanOrEqual(4);
    // Subsets have no character map, so a space is known by its width: the only glyph here with no outline.
    const spaces = new Set(Object.values(FONT_FILES).slice(0, 5).map((f) => fontkit.create(readFileSync(`node_modules/${f.source}`)).glyphForCodePoint(32).advanceWidth));
    for (const [i, font] of fonts.entries()) {
      for (let gid = 1; gid < font.numGlyphs; gid++) {
        const glyph = font.getGlyph(gid);
        if (glyph.path.toSVG() === '' && !spaces.has(glyph.advanceWidth)) throw new Error(`font ${i}: glyph ${gid} has no outline`);
      }
    }
  });

  it('writes Japanese and Chinese text with Noto Sans JP, only when needed', async () => {
    const latin = await run([md('a.md', 'Only Latin text.')]);
    const baseFonts = async (f: StudioFile) =>
      [...(await PDFDocument.load(await bytesOf(f))).context.enumerateIndirectObjects()]
        .filter(([, o]) => o instanceof PDFDict && o.get(PDFName.of('Type'))?.toString() === '/FontDescriptor')
        .map(([, o]) => (o as PDFDict).get(PDFName.of('FontName'))!.toString().replace(/^\/[A-Z]+\+|-\d+$/g, ''))
        .sort();
    expect(await baseFonts(latin.outputs[0]!)).toEqual(['/NotoSans-Regular']);
    const ja = await run([md('ja.md', '# 見出し\n\n日本語の文章です。中文也可以。')]);
    expect(ja.warnings).toEqual([]);
    expect(await baseFonts(ja.outputs[0]!)).toEqual(['/NotoSans-Bold', '/NotoSans-Regular', '/NotoSansJP-Bold', '/NotoSansJP-Regular']);
    expect(await textOf(ja.outputs[0]!)).toContain('日本語の文章です。中文也可以。');
  });

  it('shows the pictures added with the Markdown, and names the ones it couldn’t show', async () => {
    const picture: StudioFile = { name: 'img/chart.png', kind: 'png', blob: new Blob([png(40, 20) as Uint8Array<ArrayBuffer>]) };
    const extra: StudioFile = { name: 'unused.png', kind: 'png', blob: new Blob([png(2, 2) as Uint8Array<ArrayBuffer>]) };
    const source = '![Chart](img/chart.png)\n\n![Missing](missing.png)\n\n![Web](https://example.com/a.png)\n\n<img src="chart.png" alt="again">';
    const { outputs, warnings } = await run([md('doc.md', source), picture, extra]);
    expect(outputs).toHaveLength(1);
    const doc = await PDFDocument.load(await bytesOf(outputs[0]!));
    const images = [...doc.context.enumerateIndirectObjects()].filter(([, o]) => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype'))?.toString() === '/Image');
    expect(images).toHaveLength(1); // Embedded once, drawn twice.
    expect(warnings).toEqual([
      '"doc.md" shows a picture that wasn’t added: missing.png. Add it with the Markdown file to include it.',
      '"doc.md" shows a picture from the web, which is not downloaded: only files you add are used.',
      'This picture is not shown by the Markdown: unused.png.',
    ]);
    expect(await textOf(outputs[0]!)).toContain('[Missing]');
  });

  it('links to headings within the document', async () => {
    const { outputs } = await run([md('a.md', '[Go to setup](#setup)\n\n## Setup\n\nText.')]);
    const doc = await PDFDocument.load(await bytesOf(outputs[0]!));
    const annot = doc.context.lookup(doc.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray).get(0), PDFDict);
    expect(annot.lookup(PDFName.of('Dest'), PDFArray).size()).toBe(5);
  });

  it('says which characters it cannot show, and what HTML it shows as text', async () => {
    const { warnings } = await run([md('a.md', 'Emoji 😀 here.\n\n<div><b>Note</b>: kept as text</div>')]);
    expect(warnings).toEqual(['Some characters in "a.md" are not in the fonts available and appear as "?": 😀', 'HTML in "a.md" is shown as plain text.']);
  });

  it('makes one PDF per Markdown file, with the chosen page size and no page numbers', async () => {
    const { outputs } = await run([md('a.md', '# A'), md('b.md', '# B')], { pageSize: 'letter', pageNumbers: false });
    expect(outputs.map((o) => o.name)).toEqual(['a.pdf', 'b.pdf']);
    const doc = await PDFDocument.load(await bytesOf(outputs[0]!));
    expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    expect((await textOf(outputs[0]!)).trim()).toBe('A');
  });

  it('flows long documents onto more pages, numbered', async () => {
    const long = Array.from({ length: 120 }, (_, i) => `Paragraph ${i + 1} with some words to fill the line.`).join('\n\n');
    const { outputs } = await run([md('long.md', `${long}\n\n\`\`\`\n${'code line\n'.repeat(80)}\`\`\``)]);
    const text = await textOf(outputs[0]!);
    const doc = await PDFDocument.load(await bytesOf(outputs[0]!));
    expect(doc.getPageCount()).toBeGreaterThan(3);
    expect(text).toContain(`1 / ${doc.getPageCount()}`);
    expect(text).toContain('Paragraph 120 with some words');
    expect(text.match(/code line/g)).toHaveLength(80);
  });

  it('needs a Markdown file', async () => {
    const picture: StudioFile = { name: 'a.png', kind: 'png', blob: new Blob([png(2, 2) as Uint8Array<ArrayBuffer>]) };
    await expect(run([picture])).rejects.toThrow('Add a Markdown file (.md)');
  });
});

describe('equations', () => {
  const lexer = new Marked({ gfm: true }, mathExtension);
  /** The equations in a Markdown snippet: [TeX, displayed]. */
  const equations = (src: string) => {
    const found: [string, boolean][] = [];
    lexer.walkTokens(lexer.lexer(src), (t) => {
      if (isMath(t)) found.push([t.text, t.display]);
      if (isMathFence(t)) found.push([t.text, true]);
    });
    return found;
  };

  it('finds them as GitHub, Pandoc and AI chat exports write them', () => {
    expect(equations('Euler: $e^{i\\pi}+1=0$, and $a_1 + b_1$.')).toEqual([
      ['e^{i\\pi}+1=0', false],
      ['a_1 + b_1', false],
    ]);
    expect(equations('$$\nx = \\frac{1}{2}\n$$')).toEqual([['x = \\frac{1}{2}', true]]);
    expect(equations('Inline \\(x^2\\), shown \\[\\int f\\], and $`y`$.')).toEqual([
      ['x^2', false],
      ['\\int f', true],
      ['y', false],
    ]);
    expect(equations('```math\n\\sum_i x_i\n```')).toEqual([['\\sum_i x_i', true]]);
    expect(equations('| a | $x^2$ |\n|---|---|\n| 1 | $\\sqrt 2$ |\n\n- $\\alpha$')).toEqual([
      ['x^2', false],
      ['\\sqrt 2', false],
      ['\\alpha', false],
    ]);
  });

  it('leaves prices, escaped dollars and code alone', () => {
    expect(equations('It costs $5 and $10, or \\$3 with `$x$` in code.')).toEqual([]);
    expect(equations('```\n$$x$$\n```')).toEqual([]);
    expect(hasMath(lexer.lexer('No maths here, only $5.'))).toBe(false);
    expect(hasMath(lexer.lexer('- a list with $x$'))).toBe(true);
  });

  it('draws smooth quadratic curves with the reflected control point', () => {
    // T reflects the last Q's control point (10,10) about (20,0): (30,-10). As a cubic, from (20,0) to (40,0): (26.67,-6.67), (33.33,-6.67).
    const ops = svgPathOperators('M0 0Q10 10 20 0T40 0Z').map(String);
    const numbers = ops[2]!.split(' ').slice(0, 6).map((n) => Math.round(Number(n) * 100) / 100);
    expect([numbers, ops[2]!.split(' ').at(-1)]).toEqual([[26.67, -6.67, 33.33, -6.67, 40, 0], 'c']);
    expect(ops.at(-1)).toBe('h');
  });

  it('typesets them, with their TeX as the PDF’s text', async () => {
    const source = [
      '# Energy $E = mc^2$',
      '',
      'Euler’s identity $e^{i\\pi} + 1 = 0$ is famous.',
      '',
      '$$',
      'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}',
      '$$',
      '',
      '| Shape | Area |',
      '|---|---|',
      '| Circle | $\\pi r^2$ |',
    ].join('\n');
    const { outputs, warnings } = await run([md('maths.md', source)]);
    expect(warnings).toEqual([]);
    const text = await textOf(outputs[0]!);
    expect(text).toContain('e^{i\\pi} + 1 = 0');
    expect(text).toContain('x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}');
    expect(text).toContain('\\pi r^2');
    expect(text).not.toContain('$');
    // The bookmark names the heading with its equation.
    const doc = await PDFDocument.load(await bytesOf(outputs[0]!));
    const first = doc.catalog.lookup(PDFName.of('Outlines'), PDFDict).lookup(PDFName.of('First'), PDFDict);
    expect(first.lookup(PDFName.of('Title'), PDFHexString).decodeText()).toBe('Energy E = mc^2');
    // Drawn as outlines: only the document's own fonts are embedded.
    const names = [...doc.context.enumerateIndirectObjects()]
      .map(([, o]) => o)
      .filter((o): o is PDFDict => o instanceof PDFDict && o.get(PDFName.of('Type'))?.toString() === '/FontDescriptor')
      .map((o) => String(o.get(PDFName.of('FontName'))));
    expect(names.length).toBeGreaterThan(0);
    expect(names.every((n) => /Noto/.test(n))).toBe(true);
  });

  it('makes room for a tall equation in a line', async () => {
    const pageText = async (src: string) => {
      const { outputs } = await run([md('a.md', src)]);
      return outputs[0]!;
    };
    const flat = await PDFDocument.load(await bytesOf(await pageText('Before\n\nLine with $x$ in it\n\nAfter')));
    const tall = await PDFDocument.load(await bytesOf(await pageText('Before\n\nLine with $\\displaystyle\\sum_{i=1}^{n} \\frac{a_i}{b_i}$ in it\n\nAfter')));
    // The text after the tall equation is drawn lower: its content stream positions differ.
    const lastY = (doc: PDFDocument) => {
      const contents = doc.getPage(0).node.Contents();
      const streams = contents instanceof PDFArray ? contents.asArray().map((r) => doc.context.lookup(r)) : [contents];
      const ops = streams.map((s) => new TextDecoder().decode(decodePDFRawStream(s as PDFRawStream).decode())).join('\n');
      const ys = [...ops.matchAll(/1 0 0 1 [\d.]+ ([\d.]+) Tm/g)].map((m) => Number(m[1]));
      return Math.min(...ys.filter((y) => y > 100));
    };
    expect(lastY(flat) - lastY(tall)).toBeGreaterThan(8);
  });

  it('draws numbered equations, with the number at the right edge of the text', async () => {
    const { mathRenderer } = await import('./math');
    const math = mathRenderer();
    const box = math.render('A_p(N) = \\sum_{k \\,:\\, |k/N - p| \\,<\\, |k/N - q| \\ \\text{for every other } q} \\binom{N}{k}\\, p^{k} (1-p)^{N-k} .\n\\tag{1}', true);
    expect(math.errors).toEqual([]);
    // Once drawn as nothing: MathJax makes numbered equations page-wide, sized by the browser.
    expect(box.width).toBeGreaterThan(10);
    expect(box.height + box.depth).toBeGreaterThan(2);
    const right = (items: typeof box.items) => Math.max(...items.filter((i) => i.kind === 'path').map((i) => i.m[4]));
    const wide = box.fill!(40);
    expect(wide.width).toBe(40);
    // Drawn within its width; laid out across 40 ems, its number moves out to the right edge.
    expect(right(box.items) * box.unit).toBeLessThanOrEqual(box.width);
    expect(right(wide.items) * box.unit).toBeGreaterThan(38);
    expect(right(wide.items) * box.unit).toBeLessThanOrEqual(40);

    const { outputs, warnings } = await run([md('a.md', '$$\nE = mc^2 \\tag{2}\n$$\n\n$$\\begin{align} a &= b \\tag{3a} \\\\ c &= d \\tag{3b} \\end{align}$$')]);
    expect(warnings).toEqual([]);
    expect(await textOf(outputs[0]!)).toContain('E = mc^2 \\tag{2}');
  });

  it('shows an equation that can’t be read in red, as written, and says so', async () => {
    const { outputs, warnings } = await run([md('a.md', 'Good $x^2$, bad $\\frac{1}{$ and $\\nosuchcommand{x}$.')]);
    expect(warnings).toEqual(['2 equations in "a.md" could not be read, so they are shown in red as written. The first: Missing close brace']);
    expect(await textOf(outputs[0]!)).toContain('\\frac{1}{');
  });
});
