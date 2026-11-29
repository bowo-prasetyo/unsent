import { useEffect, useState } from 'react';
import type { Recipe } from '../../core/pipeline';
import { DEFAULT_SETTINGS, getLibrary, type HistoryEntry, type Library, type SavedRecipe, type Settings } from './library';

export interface LibraryState {
  lib: Library | null;
  ready: boolean;
  persistent: boolean;
  recipes: SavedRecipe[];
  history: HistoryEntry[];
  settings: Settings;
}

/**
 * Live view of the library. Loads after mount (pre-rendered HTML has no
 * library, and hydration must match it) and refreshes on every change, in
 * this tab or another.
 */
export function useLibrary(options: { history?: boolean } = {}): LibraryState {
  const [state, setState] = useState<LibraryState>({ lib: null, ready: false, persistent: true, recipes: [], history: [], settings: DEFAULT_SETTINGS });
  useEffect(() => {
    let live = true;
    let unsubscribe = () => {};
    void getLibrary().then((lib) => {
      const refresh = async () => {
        const [recipes, history, settings] = await Promise.all([
          lib.listRecipes(),
          options.history ? lib.listHistory() : Promise.resolve([]),
          lib.getSettings(),
        ]);
        if (live) setState({ lib, ready: true, persistent: lib.persistent, recipes, history, settings });
      };
      unsubscribe = lib.subscribe(() => void refresh());
      void refresh();
    });
    return () => {
      live = false;
      unsubscribe();
    };
  }, [options.history]);
  return state;
}

// A recipe chosen on the Library page, picked up by the workspace on the next page.
let pending: Recipe | null = null;
export const setPendingRecipe = (recipe: Recipe) => {
  pending = recipe;
};
export const takePendingRecipe = (): Recipe | null => {
  const r = pending;
  pending = null;
  return r;
};
