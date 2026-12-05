// The operations' and landing pages' words in the reader's language. Their English is in the
// definitions (src/modules/*/operations.ts, src/modules/index.ts, src/landing/landings.ts); each is
// looked up under a key made from the operation's id or the page's slug (ops.<id>.title,
// ops.<id>.params.<key>.label, landings.<slug>.faq.0.q…). scripts/make-messages.mjs writes every key
// with its English into src/locales/tools/en.json for translators (see opMessages.ts).
import type { FaqItem, Landing } from '../landing/landings';
import type { OperationDef, ParamDef } from '../core/types';
import { tm } from './messages';

/** An option's value as a key: letters, digits, - and _, with any other character as _ and its code (">" is "_3e"). */
export const optionKey = (value: string) => value.replace(/[^\w-]/g, (c) => `_${c.codePointAt(0)!.toString(16)}`) || '_empty';

type Op = Pick<OperationDef, 'id' | 'title' | 'description'>;
export const opTitle = (op: Op) => tm(`ops.${op.id}.title`, op.title);
export const opDescription = (op: Op) => tm(`ops.${op.id}.description`, op.description);

export const paramLabel = (opId: string, p: ParamDef) => tm(`ops.${opId}.params.${p.key}.label`, p.label);
export const paramHelp = (opId: string, p: ParamDef) => (p.help ? tm(`ops.${opId}.params.${p.key}.help`, p.help) : undefined);
export const paramPlaceholder = (opId: string, p: ParamDef) =>
  p.type === 'text' && p.placeholder ? tm(`ops.${opId}.params.${p.key}.placeholder`, p.placeholder) : undefined;
export const paramUnit = (opId: string, p: ParamDef) => (p.type === 'number' && p.unit ? tm(`ops.${opId}.params.${p.key}.unit`, p.unit) : undefined);
export const optionLabel = (opId: string, p: ParamDef, o: { value: string; label: string }) =>
  tm(`ops.${opId}.params.${p.key}.options.${optionKey(o.value)}`, o.label);

export const moduleTitle = (m: { id: string; title: string }) => tm(`modules.${m.id}.title`, m.title);

/** A landing page's words. */
export const landingText = (l: Landing, field: 'title' | 'description' | 'inputLabel') => tm(`landings.${l.slug}.${field}`, l[field]);
export const landingHighlight = (l: Landing, i: number) => tm(`landings.${l.slug}.highlights.${i}`, l.highlights[i]!);
export const landingFaq = (l: Landing, i: number): FaqItem => {
  const f = l.faq[i]!;
  return { q: tm(`landings.${l.slug}.faq.${i}.q`, f.q), a: tm(`landings.${l.slug}.faq.${i}.a`, f.a) };
};
