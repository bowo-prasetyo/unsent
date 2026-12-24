import { tm, tmn } from '../../../i18n/messages';
import { throwIfAborted } from '../../../core/executor';
import { decodeText } from '../../../core/detect';
import { IMAGE_KINDS, type ParamValues, type RunContext, type StudioFile } from '../../../core/types';
import { fetchFont, type FontLoader } from './fonts';
import { markdownToPdf, type MarkdownPdfOptions } from './render';

let loadFont: FontLoader = fetchFont;

/** Tests read the fonts from node_modules instead of fetching them. */
export function useFontLoader(loader: FontLoader): void {
  loadFont = loader;
}

const isImage = (f: StudioFile) => (IMAGE_KINDS as readonly string[]).includes(f.kind);

/** Each Markdown file becomes a PDF; the pictures given with them are shown where they refer to them. */
export async function fromMarkdown(inputs: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const docs = inputs.filter((f) => f.kind === 'markdown');
  const images = inputs.filter(isImage);
  if (!docs.length) throw new Error(tm('tools.code.markdownPdf.noMarkdown', 'Add a Markdown file (.md) to turn into a PDF; pictures are added with it.'));
  const opts: MarkdownPdfOptions = {
    pageSize: params.pageSize === 'letter' ? 'letter' : 'a4',
    textSize: params.textSize === 'small' || params.textSize === 'large' ? params.textSize : 'medium',
    pageNumbers: params.pageNumbers !== false,
  };
  const used = new Set<StudioFile>();
  const outputs: StudioFile[] = [];
  for (const [i, doc] of docs.entries()) {
    throwIfAborted(ctx.signal);
    const source = decodeText(new Uint8Array(await doc.blob.arrayBuffer()));
    const result = await markdownToPdf(source, doc.name, opts, images, loadFont, ctx.warn);
    result.used.forEach((f) => used.add(f));
    outputs.push({ name: doc.name.replace(/\.[^./]+$/, '') + '.pdf', kind: 'pdf', blob: new Blob([result.bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }) });
    ctx.progress((i + 1) / docs.length);
  }
  const unused = images.filter((f) => !used.has(f));
  if (unused.length) {
    ctx.warn(
      tmn(
        'tools.code.markdownPdf.unusedImages',
        'This picture is not shown by the Markdown: {{names}}.',
        'These pictures are not shown by the Markdown: {{names}}.',
        unused.length,
        { names: unused.map((f) => f.name).join(', ') },
      ),
    );
  }
  return outputs;
}
