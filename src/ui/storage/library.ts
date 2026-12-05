import { tm } from '../../i18n/messages';
/**
 * The user's library: saved recipes, run history and settings, stored in
 * IndexedDB in this browser only. Nothing here is ever uploaded or synced,
 * and history never stores file contents: only settings, counts, sizes and
 * the first few file names, so a past run can be repeated.
 *
 * If IndexedDB is unavailable (some private-browsing modes, blocked storage),
 * an in-memory library is used instead and `persistent` is false, so the UI
 * can say that nothing will be kept.
 */
import type { Recipe, RecipeStep } from '../../core/pipeline';
import type { DiskSetting } from '../../core/spill';
import type { FileKind } from '../../core/types';

export interface SavedRecipe extends Recipe {
  createdAt: number;
  updatedAt: number;
}

export type RunStatus = 'done' | 'partial' | 'failed' | 'cancelled';

export interface HistoryEntry {
  id: string;
  at: number;
  durationMs: number;
  steps: RecipeStep[];
  /** Step titles at the time of the run, for display. */
  titles: string[];
  inputs: { count: number; bytes: number; kinds: FileKind[]; names: string[] };
  outputs: { count: number; bytes: number };
  failures: number;
  status: RunStatus;
  error?: string;
}

export interface Settings {
  keepHistory: boolean;
  /** Write results of large batches to on-device storage instead of memory. */
  resultsOnDisk: DiskSetting;
}

export const DEFAULT_SETTINGS: Settings = { keepHistory: true, resultsOnDisk: 'auto' };
/** History is a convenience, not an archive. */
export const MAX_HISTORY = 200;
/** File names kept per run; enough to recognise it. */
export const MAX_NAMES = 5;

export interface Library {
  /** False when changes only last until the page is closed. */
  readonly persistent: boolean;
  listRecipes(): Promise<SavedRecipe[]>;
  saveRecipe(recipe: { id?: string; name: string; steps: RecipeStep[] }): Promise<SavedRecipe>;
  deleteRecipe(id: string): Promise<void>;
  listHistory(): Promise<HistoryEntry[]>;
  addHistory(entry: Omit<HistoryEntry, 'id'>): Promise<void>;
  deleteHistory(id: string): Promise<void>;
  clearHistory(): Promise<void>;
  getSettings(): Promise<Settings>;
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  /** Called after any change, in this tab or another one. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const byName = (a: SavedRecipe, b: SavedRecipe) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
const newestFirst = (a: HistoryEntry, b: HistoryEntry) => b.at - a.at;

// ---------------------------------------------------------------------------
// Change notifications (this tab, and other tabs via BroadcastChannel)
// ---------------------------------------------------------------------------

function notifier(channelName: string) {
  const listeners = new Set<() => void>();
  const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(channelName) : null;
  const fire = () => listeners.forEach((l) => l());
  if (channel) channel.onmessage = fire;
  return {
    changed() {
      fire();
      channel?.postMessage('changed');
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

// ---------------------------------------------------------------------------
// In-memory library (fallback, and a reference implementation)
// ---------------------------------------------------------------------------

export function memoryLibrary(): Library {
  const recipes = new Map<string, SavedRecipe>();
  let history: HistoryEntry[] = [];
  let settings = { ...DEFAULT_SETTINGS };
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((l) => l());
  return {
    persistent: false,
    listRecipes: async () => [...recipes.values()].sort(byName),
    async saveRecipe({ id, name, steps }) {
      const now = Date.now();
      const existing = id ? recipes.get(id) : undefined;
      const saved: SavedRecipe = { id: existing?.id ?? newId(), name, steps, createdAt: existing?.createdAt ?? now, updatedAt: now };
      recipes.set(saved.id, saved);
      changed();
      return saved;
    },
    async deleteRecipe(id) {
      recipes.delete(id);
      changed();
    },
    listHistory: async () => [...history].sort(newestFirst),
    async addHistory(entry) {
      history = [{ ...entry, id: newId() }, ...history].sort(newestFirst).slice(0, MAX_HISTORY);
      changed();
    },
    async deleteHistory(id) {
      history = history.filter((h) => h.id !== id);
      changed();
    },
    async clearHistory() {
      history = [];
      changed();
    },
    getSettings: async () => ({ ...settings }),
    async setSettings(patch) {
      settings = { ...settings, ...patch };
      changed();
      return { ...settings };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

// ---------------------------------------------------------------------------
// IndexedDB library
// ---------------------------------------------------------------------------

const DB_NAME = 'file-studio';
const DB_VERSION = 1;
const LEGACY_RECIPES_KEY = 'file-studio.recipes.v1';

const request = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = factory.open(DB_NAME, DB_VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('recipes')) db.createObjectStore('recipes', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('history')) db.createObjectStore('history', { keyPath: 'id' }).createIndex('at', 'at');
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings');
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error(tm('library.olderVersion', 'The library is open in an older version of this page; close other tabs and reload.')));
  });
}

/** Minimal storage interface so tests can pass a fake localStorage. */
export interface LegacyStore {
  getItem(key: string): string | null;
  removeItem(key: string): void;
}

/** Move recipes saved by earlier versions (localStorage) into IndexedDB, once. */
async function migrateLegacy(db: IDBDatabase, legacy: LegacyStore | undefined): Promise<void> {
  let raw: string | null = null;
  try {
    raw = legacy?.getItem(LEGACY_RECIPES_KEY) ?? null;
  } catch {
    return;
  }
  if (!raw) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = [];
  }
  const now = Date.now();
  const tx = db.transaction('recipes', 'readwrite');
  const store = tx.objectStore('recipes');
  for (const r of Array.isArray(parsed) ? parsed : []) {
    if (r && typeof r.name === 'string' && Array.isArray(r.steps)) {
      store.put({ id: typeof r.id === 'string' ? r.id : newId(), name: r.name, steps: r.steps, createdAt: now, updatedAt: now } satisfies SavedRecipe);
    }
  }
  await done(tx);
  try {
    legacy?.removeItem(LEGACY_RECIPES_KEY);
  } catch {
    /* harmless: the next start imports the same recipes again by id */
  }
}

export async function indexedDbLibrary(factory: IDBFactory, legacy?: LegacyStore): Promise<Library> {
  const db = await openDatabase(factory);
  await migrateLegacy(db, legacy);
  const notify = notifier('file-studio-library');
  const read = async <T>(store: string, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => request(fn(db.transaction(store).objectStore(store)));
  const write = async (store: string, fn: (s: IDBObjectStore) => void): Promise<void> => {
    const tx = db.transaction(store, 'readwrite');
    fn(tx.objectStore(store));
    await done(tx);
    notify.changed();
  };

  const getSettings = async (): Promise<Settings> => {
    const stored = (await read('settings', (s) => s.get('settings'))) as Partial<Settings> | undefined;
    return { ...DEFAULT_SETTINGS, ...stored };
  };

  return {
    persistent: true,
    listRecipes: async () => ((await read('recipes', (s) => s.getAll())) as SavedRecipe[]).sort(byName),
    async saveRecipe({ id, name, steps }) {
      const existing = id ? ((await read('recipes', (s) => s.get(id))) as SavedRecipe | undefined) : undefined;
      const now = Date.now();
      const saved: SavedRecipe = { id: existing?.id ?? id ?? newId(), name, steps, createdAt: existing?.createdAt ?? now, updatedAt: now };
      await write('recipes', (s) => s.put(saved));
      return saved;
    },
    deleteRecipe: (id) => write('recipes', (s) => s.delete(id)),
    listHistory: async () => ((await read('history', (s) => s.getAll())) as HistoryEntry[]).sort(newestFirst),
    async addHistory(entry) {
      const tx = db.transaction('history', 'readwrite');
      const store = tx.objectStore('history');
      store.put({ ...entry, id: newId() });
      // Keep only the newest MAX_HISTORY entries: walk the "at" index oldest-first and trim.
      const count = await request(store.count());
      let excess = count - MAX_HISTORY;
      if (excess > 0) {
        await new Promise<void>((resolve, reject) => {
          const cursor = store.index('at').openCursor();
          cursor.onsuccess = () => {
            const c = cursor.result;
            if (!c || excess <= 0) return resolve();
            c.delete();
            excess--;
            c.continue();
          };
          cursor.onerror = () => reject(cursor.error);
        });
      }
      await done(tx);
      notify.changed();
    },
    deleteHistory: (id) => write('history', (s) => s.delete(id)),
    clearHistory: () => write('history', (s) => s.clear()),
    getSettings,
    async setSettings(patch) {
      const next = { ...(await getSettings()), ...patch };
      await write('settings', (s) => s.put(next, 'settings'));
      return next;
    },
    subscribe: notify.subscribe,
  };
}

// ---------------------------------------------------------------------------
// App-wide instance
// ---------------------------------------------------------------------------

let instance: Promise<Library> | undefined;

/** The library for this page. Falls back to memory if IndexedDB can't be opened. */
export function getLibrary(): Promise<Library> {
  instance ??= (async () => {
    try {
      if (typeof indexedDB === 'undefined') throw new Error('IndexedDB unavailable');
      let legacy: LegacyStore | undefined;
      try {
        legacy = localStorage;
      } catch {
        legacy = undefined;
      }
      return await indexedDbLibrary(indexedDB, legacy);
    } catch {
      return memoryLibrary();
    }
  })();
  return instance;
}
