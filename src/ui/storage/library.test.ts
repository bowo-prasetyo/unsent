import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createRegistry } from '../../modules';
import { indexedDbLibrary, MAX_HISTORY, memoryLibrary, type HistoryEntry, type Library } from './library';
import { exportRecipes, parseRecipesFile } from './recipesFile';

const entry = (at: number, extra: Partial<HistoryEntry> = {}): Omit<HistoryEntry, 'id'> => ({
  at,
  durationMs: 10,
  steps: [{ opId: 'pdf.merge', params: {} }],
  titles: ['Merge PDFs'],
  inputs: { count: 2, bytes: 100, kinds: ['pdf'], names: ['a.pdf', 'b.pdf'] },
  outputs: { count: 1, bytes: 90 },
  failures: 0,
  status: 'done',
  ...extra,
});

// The same behaviour is required of both implementations.
describe.each([
  ['IndexedDB', () => indexedDbLibrary(new IDBFactory())],
  ['memory', async () => memoryLibrary()],
] as const)('%s library', (_name, make: () => Promise<Library>) => {
  it('saves, lists by name, updates and deletes recipes', async () => {
    const lib = await make();
    const b = await lib.saveRecipe({ name: 'beta', steps: [{ opId: 'pdf.merge', params: {} }] });
    await lib.saveRecipe({ name: 'Alpha', steps: [] });
    expect((await lib.listRecipes()).map((r) => r.name)).toEqual(['Alpha', 'beta']);
    const renamed = await lib.saveRecipe({ id: b.id, name: 'Beta 2', steps: b.steps });
    expect(renamed.createdAt).toBe(b.createdAt);
    expect(renamed.id).toBe(b.id);
    await lib.deleteRecipe(b.id);
    expect((await lib.listRecipes()).map((r) => r.name)).toEqual(['Alpha']);
  });

  it('keeps history newest first and caps it', async () => {
    const lib = await make();
    for (let i = 0; i < MAX_HISTORY + 5; i++) await lib.addHistory(entry(1000 + i));
    const history = await lib.listHistory();
    expect(history).toHaveLength(MAX_HISTORY);
    expect(history[0]!.at).toBe(1000 + MAX_HISTORY + 4);
    expect(history.at(-1)!.at).toBe(1005); // the five oldest were dropped
    await lib.deleteHistory(history[0]!.id);
    expect(await lib.listHistory()).toHaveLength(MAX_HISTORY - 1);
    await lib.clearHistory();
    expect(await lib.listHistory()).toEqual([]);
  });

  it('has settings with defaults', async () => {
    const lib = await make();
    expect(await lib.getSettings()).toEqual({ keepHistory: true, resultsOnDisk: 'auto' });
    expect(await lib.setSettings({ keepHistory: false })).toEqual({ keepHistory: false, resultsOnDisk: 'auto' });
    expect(await lib.setSettings({ resultsOnDisk: 'always' })).toEqual({ keepHistory: false, resultsOnDisk: 'always' });
    expect(await lib.getSettings()).toEqual({ keepHistory: false, resultsOnDisk: 'always' });
  });

  it('notifies subscribers of changes', async () => {
    const lib = await make();
    let calls = 0;
    const off = lib.subscribe(() => calls++);
    await lib.saveRecipe({ name: 'x', steps: [] });
    await lib.addHistory(entry(1));
    off();
    await lib.clearHistory();
    expect(calls).toBe(2);
  });
});

describe('IndexedDB specifics', () => {
  it('persists across reopening', async () => {
    const factory = new IDBFactory();
    await (await indexedDbLibrary(factory)).saveRecipe({ name: 'kept', steps: [] });
    expect((await (await indexedDbLibrary(factory)).listRecipes()).map((r) => r.name)).toEqual(['kept']);
  });

  it('migrates recipes saved in localStorage by earlier versions, once', async () => {
    const store = new Map([['file-studio.recipes.v1', JSON.stringify([{ id: 'user.1', name: 'Old', steps: [{ opId: 'pdf.merge', params: {} }] }, { bogus: true }])]]);
    const legacy = { getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => void store.delete(k) };
    const factory = new IDBFactory();
    const lib = await indexedDbLibrary(factory, legacy);
    expect((await lib.listRecipes()).map((r) => [r.id, r.name])).toEqual([['user.1', 'Old']]);
    expect(store.size).toBe(0);
    await indexedDbLibrary(factory, legacy); // nothing left to migrate, nothing duplicated
    expect(await lib.listRecipes()).toHaveLength(1);
  });
});

describe('recipes file', () => {
  const registry = createRegistry();

  it('round-trips, validating and normalising settings', () => {
    const text = exportRecipes([{ name: 'Web photos', steps: [{ opId: 'image.resize', params: { width: 800, height: 0, bogus: 1 } }] }]);
    const { recipes, skipped } = parseRecipesFile(text, registry);
    expect(skipped).toEqual([]);
    expect(recipes[0]!.name).toBe('Web photos');
    expect(recipes[0]!.steps[0]!.params).toMatchObject({ width: 800, height: 0, fit: 'contain' });
    expect(recipes[0]!.steps[0]!.params).not.toHaveProperty('bogus');
  });

  it('skips recipes with unknown operations or invalid settings, and rejects other files', () => {
    const text = JSON.stringify({
      format: 'file-studio-recipes',
      version: 1,
      recipes: [
        { name: 'ok', steps: [{ opId: 'pdf.merge', params: {} }] },
        { name: 'evil', steps: [{ opId: 'system.exec', params: {} }] },
        { name: 'bad', steps: [{ opId: 'image.resize', params: { width: -5 } }] },
        { steps: [] },
      ],
    });
    const { recipes, skipped } = parseRecipesFile(text, registry);
    expect(recipes.map((r) => r.name)).toEqual(['ok']);
    expect(skipped).toEqual([
      { name: 'evil', reason: 'unknown operation "system.exec"' },
      { name: 'bad', reason: 'Width must be at least 0' },
      { name: '(unnamed)', reason: 'missing name or steps' },
    ]);
    expect(() => parseRecipesFile('{"hello":1}', registry)).toThrow(/not a File Studio recipes file/);
    expect(() => parseRecipesFile('nope', registry)).toThrow(/not valid JSON/);
  });
});
