import { Fragment, isValidElement, type ReactNode } from 'react';
import { richText, useT } from '../i18n/i18n';

/**
 * A message with a little markup (<strong>, <em>, <kbd>, <code>), rendered as elements and text,
 * never as HTML. A parameter can be an element, such as a link, which goes where its placeholder
 * is, so a sentence with a link in it stays one message for translators:
 *
 *   <T k="footer.family" p={{ unsent: <a href={UNSENT_URL}>Unsent</a> }} />
 */
export function T({ k, p = {} }: { k: string; p?: Record<string, ReactNode> }) {
  useT(); // renders again when the language changes
  const elements = new Map<string, ReactNode>();
  const params: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(p)) {
    if (isValidElement(value)) {
      elements.set(name, value);
      params[name] = `\u0000${name}\u0000`;
    } else params[name] = value;
  }
  const place = (text: string): ReactNode[] =>
    text.split(/\u0000(\w+)\u0000/).map((part, i) => (i % 2 ? <Fragment key={i}>{elements.get(part)}</Fragment> : part));
  return (
    <>
      {richText(k, params).map((run, i) => {
        const Tag = run.tag;
        return Tag ? <Tag key={i}>{place(run.text)}</Tag> : <Fragment key={i}>{place(run.text)}</Fragment>;
      })}
    </>
  );
}
