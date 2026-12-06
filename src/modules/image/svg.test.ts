import { describe, expect, it } from 'vitest';
import { findSvgRoot, looksLikeSvg } from '../../core/svgRoot';
import { decodeSvg, MAX_SVG_SIDE, svgAtSize, svgDrawPlan, svgHasExternalReferences, svgHasScripts, svgLength, svgSize } from './svg';

const ILLUSTRATOR = `<?xml version="1.0" encoding="utf-8"?>
<!-- Generator: Adobe Illustrator 24.0.0, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [
	<!ENTITY ns_extend "http://ns.adobe.com/Extensibility/1.0/">
]>
<svg version="1.1" xmlns="http://www.w3.org/2000/svg" x="0px" y="0px" viewBox="0 0 200 100" xml:space="preserve"><rect width="200" height="100"/></svg>`;

describe('finding the root', () => {
  it.each([
    ['plain', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ['XML declaration', '<?xml version="1.0"?>\n<svg/>'],
    ['Illustrator DOCTYPE with an internal subset', ILLUSTRATOR],
    ['a long comment', `<!--${'x'.repeat(10_000)}--><svg/>`],
    ['a stylesheet instruction', '<?xml version="1.0"?><?xml-stylesheet href="a.css"?><svg/>'],
    ['a byte-order mark and a namespace prefix', '﻿<svg:svg xmlns:svg="http://www.w3.org/2000/svg"/>'],
  ])('finds it after %s', (_what, text) => {
    expect(looksLikeSvg(text)).toBe(true);
  });

  it.each([
    ['HTML holding an SVG', '<html><svg/></html>'],
    ['an SVG only in a comment', '<!-- <svg/> --><a/>'],
    ['a longer element name', '<svgx/>'],
    ['plain text', 'svg'],
  ])('rejects %s', (_what, text) => {
    expect(looksLikeSvg(text)).toBe(false);
  });

  it('asks for more text when the prolog is cut off', () => {
    expect(findSvgRoot('<?xml version="1.0"?><!-- a long')).toBe('incomplete');
    expect(findSvgRoot('<!DOCTYPE svg [ <!ENTITY a "b">')).toBe('incomplete');
    expect(findSvgRoot('  ')).toBe('incomplete');
    expect(looksLikeSvg('<sv')).toBeNull();
  });
});

describe('size', () => {
  it.each([
    ['100', 100],
    ['100px', 100],
    ['72pt', 96],
    ['1in', 96],
    ['2.54cm', 96],
    ['25.4mm', 96],
    ['1e2', 100],
    ['50%', undefined],
    ['2em', undefined],
    ['auto', undefined],
    ['0', undefined],
    ['-5', undefined],
  ])('reads the length %s', (value, px) => {
    expect(svgLength(value)).toBe(px);
  });

  it.each([
    ['width and height', '<svg width="40" height="30" viewBox="0 0 4 3"/>', { width: 40, height: 30 }],
    ['the viewBox alone', ILLUSTRATOR, { width: 200, height: 100 }],
    ['a width and the viewBox ratio', '<svg width="400" viewBox="0,0,200,100"/>', { width: 400, height: 200 }],
    ['a height and the viewBox ratio', '<svg height="50" viewBox="0 0 200 100"/>', { width: 100, height: 50 }],
    ['relative sizes and a viewBox', '<svg width="100%" height="100%" viewBox="0 0 24 24"/>', { width: 24, height: 24 }],
    ['units', '<svg width="1in" height="72pt"/>', { width: 96, height: 96 }],
    ['a ">" inside an attribute', '<svg data-x="a>b" width="10" height="20"/>', { width: 10, height: 20 }],
  ])('from %s', (_what, text, size) => {
    expect(svgSize(text)).toEqual(size);
  });

  it('falls back to 300 × 150, as browsers do, when nothing says', () => {
    expect(svgSize('<svg/>')).toEqual({ width: 300, height: 150, assumed: true });
    expect(svgSize('<svg width="64"/>')).toEqual({ width: 64, height: 150, assumed: false });
  });

  it('is null for something else', () => {
    expect(svgSize('<html/>')).toBeNull();
  });
});

describe('the drawing plan', () => {
  it('scales its own size', () => {
    expect(svgDrawPlan({ width: 24, height: 16 }, 3)).toEqual({ width: 72, height: 48, stretch: false, limited: false });
  });

  it('draws at exactly the size a resize asks for, enlarging freely', () => {
    expect(svgDrawPlan({ width: 24, height: 16 }, 1, { width: 1920, height: 1080, fit: 'contain' })).toMatchObject({ width: 1620, height: 1080, stretch: false });
    expect(svgDrawPlan({ width: 24, height: 16 }, 1, { width: 512, height: 0, fit: 'contain' })).toMatchObject({ width: 512, height: 341 });
    // Cover: drawn large enough to cover the box, then cropped by the usual resize.
    expect(svgDrawPlan({ width: 200, height: 100 }, 1, { width: 100, height: 100, fit: 'cover' })).toMatchObject({ width: 200, height: 100, stretch: false });
    expect(svgDrawPlan({ width: 200, height: 100 }, 1, { width: 100, height: 100, fit: 'fill' })).toMatchObject({ width: 100, height: 100, stretch: true });
  });

  it('keeps within what a canvas allows', () => {
    const plan = svgDrawPlan({ width: 10_000, height: 5_000 }, 4);
    expect(plan).toEqual({ width: MAX_SVG_SIDE, height: MAX_SVG_SIDE / 2, stretch: false, limited: true });
  });
});

describe('the copy that is drawn', () => {
  it('sets the size, keeping the viewBox', () => {
    expect(svgAtSize('<svg viewBox="0 0 24 24" width="24" height="24"><path/></svg>', 96, 96, false)).toBe('<svg viewBox="0 0 24 24" width="96" height="96"><path/></svg>');
  });

  it('adds a viewBox, so the drawing scales instead of being cut off', () => {
    expect(svgAtSize("<svg width='10' height='5'/>", 40, 20, false)).toBe('<svg viewBox="0 0 10 5" width="40" height="20"/>');
  });

  it('stretches when asked', () => {
    expect(svgAtSize('<svg:svg viewBox="0 0 1 1"/>', 4, 2, true)).toBe('<svg:svg preserveAspectRatio="none" height="2" width="4" viewBox="0 0 1 1"/>');
  });

  it('keeps the prolog, written as UTF-8', () => {
    const out = svgAtSize(ILLUSTRATOR.replace('utf-8', 'ISO-8859-1'), 400, 200, false);
    expect(out.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(out).toContain('<!ENTITY ns_extend');
    expect(out).toContain('<svg height="200" width="400" version="1.1"');
    expect(out).toContain('xml:space="preserve"><rect width="200" height="100"/>');
  });
});

describe('reading the file', () => {
  it('uses the declared encoding or a byte-order mark', () => {
    const latin1 = new Uint8Array([...new TextEncoder().encode('<?xml version="1.0" encoding="ISO-8859-1"?><svg><text>'), 0xe9, ...new TextEncoder().encode('</text></svg>')]);
    expect(decodeSvg(latin1)).toContain('<text>é</text>');
    const utf16 = new Uint8Array([0xff, 0xfe, ...[...'<svg/>'].flatMap((c) => [c.charCodeAt(0), 0])]);
    expect(decodeSvg(utf16)).toBe('<svg/>');
    expect(decodeSvg(new TextEncoder().encode('<svg><text>é</text></svg>'))).toContain('é');
  });

  it('notices scripts and links to other files', () => {
    expect(svgHasScripts('<svg><script>alert(1)</script></svg>')).toBe(true);
    expect(svgHasScripts('<svg onload="x()"/>')).toBe(true);
    expect(svgHasScripts('<svg><text>description</text></svg>')).toBe(false);
    expect(svgHasExternalReferences('<svg><image href="https://example.com/a.png"/></svg>')).toBe(true);
    expect(svgHasExternalReferences('<svg><image xlink:href="photo.jpg"/></svg>')).toBe(true);
    expect(svgHasExternalReferences('<svg><style>@import url(x.css);</style></svg>')).toBe(true);
    expect(svgHasExternalReferences('<svg><use href="#a"/><image href="data:image/png;base64,AAAA"/></svg>')).toBe(false);
  });
});
