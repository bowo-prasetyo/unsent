/**
 * Handing a file to another app of the family (Unsent, Unsaid, Intact and Plumb) without uploading it
 * or storing it anywhere. The four apps share one origin, https://bowo-prasetyo.github.io, so a
 * BroadcastChannel reaches from one to another:
 *
 *  1. the sending app keeps the file in memory and opens the receiving app in a new tab, with a
 *     one-time token in its address (`#receive=<token>`; Intact's and Plumb's hash routes:
 *     `#/?receive=<token>`);
 *  2. the new tab asks for that token on the receiving app's channel, `<app>-tabs`;
 *  3. the sender answers with the file and forgets it, or forgets it after a minute if nobody asks.
 *
 * This is Intact's own protocol between its tabs (bowo-prasetyo/intact, src/tabs.js), so Intact
 * receives files from the others unchanged. Intact's and Plumb's JavaScript copies are src/family.js there.
 *
 * Keep this file the same in Unsent and Unsaid (src/family/handoff.ts): a change here is a change
 * to the protocol, and the other apps must follow.
 */

export type FamilyApp = 'unsent' | 'unsaid' | 'intact' | 'plumb';

/**
 * Where the family lives. Handoffs only work on this origin (the BroadcastChannel is per origin),
 * so a copy hosted anywhere else offers none; builds for tests set VITE_FAMILY_ORIGIN to their
 * local server.
 */
export const FAMILY_ORIGIN: string = import.meta.env.VITE_FAMILY_ORIGIN || 'https://bowo-prasetyo.github.io';

const APPS: Record<FamilyApp, { name: string; path: string; receive: (token: string) => string }> = {
  unsent: { name: 'Unsent', path: '/unsent/', receive: (t) => `#receive=${t}` },
  unsaid: { name: 'Unsaid', path: '/unsaid/', receive: (t) => `#receive=${t}` },
  intact: { name: 'Intact', path: '/intact/', receive: (t) => `#/?receive=${t}` },
  plumb: { name: 'Plumb', path: '/plumb/', receive: (t) => `#/?receive=${t}` },
};

export const appName = (app: FamilyApp) => APPS[app].name;

/** A page of a family app, by its path under the app (`csv-viewer`, `tools/merge-pdf`, `` for its home). */
export const familyUrl = (app: FamilyApp, page = '') => `${FAMILY_ORIGIN}${APPS[app].path}${page}`;

/** Whether files can be handed to the other apps from here: on the family's origin, in a browser with BroadcastChannel. */
export function canHandOff(): boolean {
  return typeof BroadcastChannel !== 'undefined' && typeof location !== 'undefined' && location.origin === FAMILY_ORIGIN;
}

/** How long a file waits for the new tab to ask for it. */
const HANDOFF_WAIT = 60_000;
const pending = new Map<string, File>();
const channels = new Map<FamilyApp, BroadcastChannel>();

/** The channel the receiving app asks on; this tab answers there for as long as it has files waiting. */
function answerOn(app: FamilyApp): BroadcastChannel {
  let channel = channels.get(app);
  if (channel) return channel;
  channel = new BroadcastChannel(`${app}-tabs`);
  const ch = channel;
  ch.onmessage = ({ data }) => {
    const want: unknown = data?.want;
    const file = typeof want === 'string' ? pending.get(want) : undefined;
    if (!file) return; // another sender's token, or the app's own tabs talking (Intact)
    pending.delete(want as string);
    // The name goes with it: a File reaches some receivers as a plain Blob, without one.
    ch.postMessage({ token: want, file, name: file.name });
  };
  channels.set(app, ch);
  return ch;
}

const newToken = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export type HandOffResult = 'opened' | 'blocked' | 'unsupported';

/**
 * Opens `page` of `app` in a new tab and hands it `file`. Call it from a click: browsers block new
 * tabs opened otherwise. Returns 'opened', 'blocked' (no tab opened) or 'unsupported' (not on the
 * family's origin, or no BroadcastChannel: nothing opened).
 */
export function handOff(app: FamilyApp, file: File, page = ''): HandOffResult {
  if (!canHandOff()) return 'unsupported';
  answerOn(app);
  const token = newToken();
  pending.set(token, file);
  setTimeout(() => pending.delete(token), HANDOFF_WAIT);
  const tab = window.open(familyUrl(app, page) + APPS[app].receive(token), '_blank');
  if (!tab) {
    pending.delete(token);
    return 'blocked';
  }
  // The receiving tab needs nothing from this one but the file, which comes over the channel.
  try {
    tab.opener = null;
  } catch {
    // Some browsers don't allow it; the tab is of the same family, so nothing is lost.
  }
  return 'opened';
}

/**
 * The token in this page's address (`#receive=<token>`), if another app is handing it a file;
 * removed from the address, so a reload doesn't ask again.
 */
export function takeReceiveToken(): string | null {
  const m = /^#receive=([\w-]{8,128})$/.exec(location.hash);
  if (!m) return null;
  history.replaceState(history.state, '', location.pathname + location.search);
  return m[1]!;
}

/** The file another app is handing to `self` under `token`, or null if none comes in time (its tab was closed, say). */
export function receiveFile(self: FamilyApp, token: string, wait = 5000): Promise<File | null> {
  if (typeof BroadcastChannel === 'undefined') return Promise.resolve(null);
  const ch = new BroadcastChannel(`${self}-tabs`);
  return new Promise((resolve) => {
    const done = (file: File | null) => {
      clearTimeout(timer);
      ch.close();
      resolve(file);
    };
    const timer = setTimeout(() => done(null), wait);
    ch.onmessage = ({ data }) => {
      if (data?.token === token && data.file instanceof Blob) {
        const f = data.file as Blob;
        const name = typeof data.name === 'string' && data.name ? data.name : f instanceof File ? f.name : 'file';
        done(new File([f], name, { type: f.type, lastModified: f instanceof File ? f.lastModified : Date.now() }));
      }
    };
    ch.postMessage({ want: token });
  });
}
