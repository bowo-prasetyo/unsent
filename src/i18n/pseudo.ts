// The pseudo-language "en-XA", for testing (docs/i18n-family.md §6): every message accented, a
// third longer and in ⟦brackets⟧, with {{placeholders}} and <tags> left as they are, so text that
// isn't translatable, or gets cut off, stands out. Loaded only when chosen (see i18n.ts).
type Messages = { [key: string]: string | Messages };

const LATIN = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const LOOKALIKES = [...'àƀçđéƒĝĥíĵķĺɱñóþǫŕšţúṽŵẋýžÀƁÇĐÉƑĜĤÍĴĶĹḾÑÓÞǪŔŠŢÚṼŴẊÝŽ'];
const ACCENTED: Record<string, string> = Object.fromEntries(LATIN.map((c, i) => [c, LOOKALIKES[i]!]));
export function pseudo(msg: string): string {
  const parts = msg.split(/(\{\{[^}]*\}\}|<\/?\w+>)/);
  const body = parts.map((p, i) => (i % 2 ? p : [...p].map((c) => ACCENTED[c] ?? c).join(''))).join('');
  const letters = msg.replace(/\{\{[^}]*\}\}|<\/?\w+>/g, '').length;
  return `⟦${body}${'·'.repeat(Math.ceil(letters / 3))}⟧`;
}
const pseudoNode = (node: string | Messages): string | Messages =>
  typeof node === 'string' ? pseudo(node) : Object.fromEntries(Object.entries(node).map(([k, v]) => [k, pseudoNode(v)]));


/** A whole catalog in the pseudo-language. */
export const pseudoCatalog = (messages: Messages): Messages => pseudoNode(messages) as Messages;
