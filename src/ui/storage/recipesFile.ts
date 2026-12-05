/**
 * Export and import saved recipes as a JSON file, so they can be backed up or
 * moved to another browser (nothing syncs by design). An imported file is
 * untrusted input: each recipe is checked against the operation registry, and
 * recipes with unknown operations or invalid settings are skipped and reported.
 */
import { tm } from '../../i18n/messages';
import { resolveParams } from '../../core/params';
import type { RecipeStep } from '../../core/pipeline';
import type { OperationRegistry } from '../../core/registry';

export const RECIPES_FORMAT = 'file-studio-recipes';
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_RECIPES = 500;
const MAX_STEPS = 50;

export function exportRecipes(recipes: { name: string; steps: RecipeStep[] }[]): string {
  return `${JSON.stringify({ format: RECIPES_FORMAT, version: 1, recipes: recipes.map(({ name, steps }) => ({ name, steps })) }, null, 2)}\n`;
}

export interface ImportResult {
  recipes: { name: string; steps: RecipeStep[] }[];
  skipped: { name: string; reason: string }[];
}

export function parseRecipesFile(text: string, registry: OperationRegistry): ImportResult {
  if (text.length > MAX_FILE_BYTES) throw new Error(tm('tools.code.recipesFile.fileTooLarge', 'This file is too large to be a workflows file.'));
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(tm('tools.code.recipesFile.workflowsFileValid', 'This is not a workflows file (it is not valid JSON).'));
  }
  const root = data as { format?: unknown; recipes?: unknown };
  if (!root || root.format !== RECIPES_FORMAT || !Array.isArray(root.recipes)) {
    throw new Error(tm('tools.code.recipesFile.unsentWorkflowsFile', 'This is not an Unsent workflows file.'));
  }
  const result: ImportResult = { recipes: [], skipped: [] };
  for (const raw of root.recipes.slice(0, MAX_RECIPES)) {
    const r = raw as { name?: unknown; steps?: unknown };
    const name = typeof r?.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 200) : '';
    if (!name || !Array.isArray(r.steps) || r.steps.length === 0 || r.steps.length > MAX_STEPS) {
      result.skipped.push({ name: name || tm('tools.code.recipesFile.unnamed', '(unnamed)'), reason: tm('tools.code.recipesFile.missingNameSteps', 'missing name or steps') });
      continue;
    }
    try {
      const steps = r.steps.map((s: unknown) => {
        const step = s as { opId?: unknown; params?: unknown };
        const op = typeof step?.opId === 'string' ? registry.get(step.opId) : undefined;
        if (!op) throw new Error(tm('tools.code.recipesFile.unknownOperation', 'unknown operation "{{op}}"', { op: String(step?.opId) }));
        const params = step.params && typeof step.params === 'object' ? (step.params as Record<string, never>) : {};
        // Validates every value and drops settings the operation doesn't have.
        return { opId: op.id, params: resolveParams(op.params, params, op.id) };
      });
      result.recipes.push({ name, steps });
    } catch (err) {
      result.skipped.push({ name, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return result;
}
