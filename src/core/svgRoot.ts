/**
 * Whether a text file is an SVG image: its root element, after the XML
 * prolog, is <svg>. Kept apart from modules/image/svg.ts, which is loaded
 * only when an SVG is drawn, because detection needs it for every file.
 */

/** Where the root element starts, after the XML prolog. */
export type SvgRoot = { start: number } | 'not-svg' | 'incomplete';

/**
 * Find the root element after any XML prolog: the XML declaration and other
 * processing instructions, comments of any length, and a DOCTYPE, including
 * one with an internal subset in brackets, as Adobe Illustrator writes.
 * "incomplete" means the text ended inside the prolog: read more of the file.
 */
export function findSvgRoot(text: string): SvgRoot {
  let i = 0;
  for (;;) {
    while (i < text.length && /[\s﻿]/.test(text[i]!)) i++;
    if (i >= text.length) return 'incomplete';
    if (text.startsWith('<?', i)) {
      const end = text.indexOf('?>', i + 2);
      if (end < 0) return 'incomplete';
      i = end + 2;
    } else if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end < 0) return 'incomplete';
      i = end + 3;
    } else if (/^<!DOCTYPE\b/i.test(text.slice(i, i + 9))) {
      // Up to the closing ">", skipping quoted strings and the [ … ] internal subset.
      let depth = 0;
      let quote = '';
      for (i += 9; i < text.length; i++) {
        const c = text[i]!;
        if (quote) {
          if (c === quote) quote = '';
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) break;
      }
      if (i >= text.length) return 'incomplete';
      i++;
    } else {
      const head = text.slice(i, i + 64);
      if (/^<([\w.-]+:)?svg[\s>/]/i.test(head)) return { start: i };
      return head.length < 64 && /^<([\w.-]+:)?s?v?g?$/i.test(head) ? 'incomplete' : 'not-svg';
    }
  }
}

/** Is this the start of an SVG file? Null when the text ended inside the XML prolog. */
export function looksLikeSvg(text: string): boolean | null {
  const root = findSvgRoot(text);
  return root === 'incomplete' ? null : typeof root === 'object';
}

