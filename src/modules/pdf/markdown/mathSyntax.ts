import type { MarkedExtension, Token, Tokens } from 'marked';

/**
 * Equations in Markdown, as GitHub, Pandoc, Typora, VS Code and AI chat
 * exports write them:
 *   - $…$ inline (no space just inside the dollars, and no digit just
 *     after the closing one, so "$5 and $10" stays text), and $`…`$;
 *   - $$…$$, on its own lines or inline;
 *   - \(…\) inline and \[…\] displayed;
 *   - fenced code blocks marked "math".
 * \$ is a dollar sign. Code spans and code blocks are left as they are.
 */

export interface MathToken extends Tokens.Generic {
  type: 'math';
  text: string;
  display: boolean;
}

const BLOCK = /^ {0,3}(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n+|$)/;
const BLOCK_START = /^ {0,3}(?:\$\$|\\\[)/m;

const INLINE: [RegExp, boolean][] = [
  [/^\$\$([\s\S]+?)\$\$/, true],
  [/^\$`([^`]+?)`\$/, false],
  [/^\\\[([\s\S]+?)\\\]/, true],
  [/^\\\(([\s\S]+?)\\\)/, false],
  // $…$: content starts and ends with a non-space; a closing $ followed by a digit is a price.
  // No backticks inside: "$5 or `$x$`" is a price and a code span.
  [/^\$(?![\s$])((?:\\[\s\S]|[^\\$\n`]|\n(?!\s*\n))*?[^\s\\`])\$(?!\d)/, false],
  [/^\$([^\s$\\])\$(?!\d)/, false],
];

export const mathExtension: MarkedExtension = {
  extensions: [
    {
      name: 'mathBlock',
      level: 'block',
      start: (src: string) => src.match(BLOCK_START)?.index,
      tokenizer(src: string) {
        const m = BLOCK.exec(src);
        if (!m) return undefined;
        const text = (m[1] ?? m[2] ?? '').trim();
        if (!text) return undefined;
        return { type: 'math', raw: m[0], text, display: true } satisfies MathToken;
      },
    },
    {
      name: 'mathInline',
      level: 'inline',
      start: (src: string) => {
        const i = src.search(/\$|\\[([]/);
        return i < 0 ? undefined : i;
      },
      tokenizer(src: string) {
        for (const [re, display] of INLINE) {
          const m = re.exec(src);
          if (m && m[1]!.trim()) return { type: 'math', raw: m[0], text: m[1]!.trim(), display } satisfies MathToken;
        }
        return undefined;
      },
    },
  ],
};

export const isMath = (t: Token): t is MathToken => t.type === 'math';

/** A fenced code block marked "math" is an equation. */
export const isMathFence = (t: Token): t is Tokens.Code => t.type === 'code' && /^(math|latex|tex|katex)$/i.test((t as Tokens.Code).lang ?? '');

/** Whether any token holds an equation, so MathJax is loaded only when needed. */
export function hasMath(tokens: Token[]): boolean {
  for (const t of tokens) {
    if (isMath(t) || isMathFence(t)) return true;
    const nested: Token[] = [];
    if ('tokens' in t && Array.isArray(t.tokens)) nested.push(...t.tokens);
    if (t.type === 'list') for (const item of (t as Tokens.List).items) nested.push(...item.tokens);
    if (t.type === 'table') {
      const tb = t as Tokens.Table;
      for (const c of [...tb.header, ...tb.rows.flat()]) nested.push(...c.tokens);
    }
    if (nested.length && hasMath(nested)) return true;
  }
  return false;
}
