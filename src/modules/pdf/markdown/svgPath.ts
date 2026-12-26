import { appendBezierCurve, closePath, lineTo, moveTo, type PDFOperator } from 'pdf-lib';

/**
 * An SVG path's data as PDF path operators, in the path's own coordinates.
 * pdf-lib has its own, but it draws smooth quadratic curves (T, which
 * MathJax's glyphs are full of) with the wrong control point, which put
 * stray strokes on brackets and letters. Quadratic curves become cubic
 * ones; arcs (which MathJax doesn't use) become straight lines.
 */
export function svgPathOperators(d: string): PDFOperator[] {
  const ops: PDFOperator[] = [];
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  let i = 0;
  let cmd = '';
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  // The last control point, for S (cubic) and T (quadratic); null after any other command.
  let cubic: [number, number] | null = null;
  let quad: [number, number] | null = null;
  const num = () => parseFloat(tokens[i++]!);
  const hasNumber = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]!);
  const curve = (x1: number, y1: number, x2: number, y2: number, ex: number, ey: number) => {
    ops.push(appendBezierCurve(x1, y1, x2, y2, ex, ey));
    x = ex;
    y = ey;
  };
  const quadratic = (qx: number, qy: number, ex: number, ey: number) => {
    curve(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey);
    quad = [qx, qy];
  };

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i]!)) cmd = tokens[i++]!;
    else if (!cmd) break;
    const rel = cmd === cmd.toLowerCase();
    const dx = rel ? x : 0;
    const dy = rel ? y : 0;
    const was = { cubic, quad };
    cubic = null;
    quad = null;
    switch (cmd.toUpperCase()) {
      case 'M':
        x = num() + dx;
        y = num() + dy;
        startX = x;
        startY = y;
        ops.push(moveTo(x, y));
        // Further pairs are lines.
        cmd = rel ? 'l' : 'L';
        break;
      case 'L':
        x = num() + dx;
        y = num() + dy;
        ops.push(lineTo(x, y));
        break;
      case 'H':
        x = num() + dx;
        ops.push(lineTo(x, y));
        break;
      case 'V':
        y = num() + dy;
        ops.push(lineTo(x, y));
        break;
      case 'C': {
        const [x1, y1, x2, y2, ex, ey] = [num() + dx, num() + dy, num() + dx, num() + dy, num() + dx, num() + dy];
        curve(x1, y1, x2, y2, ex, ey);
        cubic = [x2, y2];
        break;
      }
      case 'S': {
        const [x1, y1] = was.cubic ? [2 * x - was.cubic[0], 2 * y - was.cubic[1]] : [x, y];
        const [x2, y2, ex, ey] = [num() + dx, num() + dy, num() + dx, num() + dy];
        curve(x1, y1, x2, y2, ex, ey);
        cubic = [x2, y2];
        break;
      }
      case 'Q': {
        const [qx, qy, ex, ey] = [num() + dx, num() + dy, num() + dx, num() + dy];
        quadratic(qx, qy, ex, ey);
        break;
      }
      case 'T': {
        const [qx, qy] = was.quad ? [2 * x - was.quad[0], 2 * y - was.quad[1]] : [x, y];
        quadratic(qx, qy, num() + dx, num() + dy);
        break;
      }
      case 'A':
        // rx ry rotation large-arc sweep x y
        i += 5;
        x = num() + dx;
        y = num() + dy;
        ops.push(lineTo(x, y));
        break;
      case 'Z':
        ops.push(closePath());
        x = startX;
        y = startY;
        // Z takes no numbers: a number after it would loop forever.
        if (hasNumber()) i++;
        break;
      default:
        // Unknown: skip its numbers.
        while (hasNumber()) i++;
    }
  }
  return ops;
}
