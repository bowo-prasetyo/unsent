import { tm } from '../../i18n/messages';
import { degrees } from 'pdf-lib';
import { throwIfAborted } from '../../core/executor';
import type { ParamValues, RunContext, StudioFile } from '../../core/types';
import { groupLabel, parsePageGroups, parsePageList } from './pageRanges';
import { baseName, copyInfo, createPdf, loadPdf, savePdf, warnIfLosingFeatures } from './pdfDoc';

export async function merge(inputs: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const out = await createPdf();
  for (const [i, input] of inputs.entries()) {
    throwIfAborted(ctx.signal);
    const src = await loadPdf(input);
    if (i === 0) copyInfo(src, out);
    warnIfLosingFeatures(src, input.name, ctx.warn);
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
    ctx.progress((i + 1) / inputs.length);
  }
  const name = String(params.fileName).trim();
  return [await savePdf(out, name.toLowerCase().endsWith('.pdf') ? name : `${name}.pdf`)];
}

export async function split([input]: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const src = await loadPdf(input!);
  warnIfLosingFeatures(src, input!.name, ctx.warn);
  const count = src.getPageCount();
  const groups =
    params.mode === 'every' ? src.getPageIndices().map((i) => [i]) : parsePageGroups(String(params.pages), count);
  const base = baseName(input!.name);
  const outputs = [];
  for (const [i, group] of groups.entries()) {
    throwIfAborted(ctx.signal);
    const doc = await createPdf();
    copyInfo(src, doc);
    (await doc.copyPages(src, group)).forEach((p) => doc.addPage(p));
    outputs.push(await savePdf(doc, `${base}-p${groupLabel(group)}.pdf`));
    ctx.progress((i + 1) / groups.length);
  }
  return outputs;
}

export async function rotate([input]: StudioFile[], params: ParamValues, _ctx: RunContext): Promise<StudioFile[]> {
  // Modify in place so forms, bookmarks and everything else survive untouched.
  const doc = await loadPdf(input!);
  const pages = doc.getPages();
  const targets = new Set(parsePageList(String(params.pages), pages.length));
  const delta = Number(params.angle);
  for (const i of targets) {
    const page = pages[i]!;
    page.setRotation(degrees((((page.getRotation().angle + delta) % 360) + 360) % 360));
  }
  return [await savePdf(doc, input!.name)];
}

export async function reorder([input]: StudioFile[], params: ParamValues, ctx: RunContext): Promise<StudioFile[]> {
  const src = await loadPdf(input!);
  warnIfLosingFeatures(src, input!.name, ctx.warn);
  const order = parsePageList(String(params.pages), src.getPageCount());
  const doc = await createPdf();
  copyInfo(src, doc);
  (await doc.copyPages(src, order)).forEach((p) => doc.addPage(p));
  return [await savePdf(doc, input!.name)];
}

export async function deletePages([input]: StudioFile[], params: ParamValues, _ctx: RunContext): Promise<StudioFile[]> {
  const doc = await loadPdf(input!);
  const count = doc.getPageCount();
  const remove = [...new Set(parsePageList(String(params.pages), count))].sort((a, b) => b - a);
  if (remove.length >= count) throw new Error(tm('tools.code.pdf.deleteEveryPage', 'Cannot delete every page of a document'));
  remove.forEach((i) => doc.removePage(i));
  return [await savePdf(doc, input!.name)];
}
