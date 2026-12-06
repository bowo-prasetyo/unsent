import { tm } from '../../i18n/messages';

/**
 * Drawing an SVG into pixels. Browsers draw SVG only on the page, not in a
 * worker (createImageBitmap refuses it there), so the operation worker asks
 * the page to draw it (core/worker/pool.ts) and gets a bitmap back.
 *
 * The SVG is drawn as an image (an <img> from a blob: URL), the way browsers
 * show SVG in <img> tags: its scripts never run, and it cannot load anything
 * outside itself (external images, fonts or stylesheets). Nothing is added
 * to the page.
 */
export type SvgRenderer = (svg: string, width: number, height: number) => Promise<ImageBitmap>;

let renderer: SvgRenderer | undefined;

/** Used by the operation worker, to have the page draw SVGs. */
export function setSvgRenderer(r: SvgRenderer | undefined): void {
  renderer = r;
}

export function renderSvg(svg: string, width: number, height: number): Promise<ImageBitmap> {
  if (renderer) return renderer(svg, width, height);
  if (typeof document !== 'undefined') return renderSvgInPage(svg, width, height);
  return Promise.reject(new Error(tm('tools.code.svg.needsBrowser', 'SVG images can only be drawn in a browser')));
}

/** Draw an SVG, already sized by svgAtSize, into a bitmap of `width` × `height` pixels. On the page only. */
export async function renderSvgInPage(svg: string, width: number, height: number): Promise<ImageBitmap> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image(width, height);
    img.src = url;
    try {
      await img.decode();
    } catch (err) {
      throw new Error(tm('tools.code.svg.couldDraw', 'The browser could not draw this SVG. It may be damaged or not valid XML.'), { cause: err });
    }
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(tm('tools.code.canvas.couldCreateD', 'Could not create a 2D canvas context'));
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.transferToImageBitmap();
  } finally {
    URL.revokeObjectURL(url);
  }
}
