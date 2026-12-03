import { useEffect, useRef, useState } from 'react';
import type { Recipe } from '../core/pipeline';
import { downloadBlob, formatBytes, kindLabel } from './format';
import { homePath, navigate, onLinkClick } from './router';
import { registry } from './runtime';
import type { HistoryEntry, SavedRecipe, Settings } from './storage/library';
import { exportRecipes, parseRecipesFile } from './storage/recipesFile';
import { setPendingRecipe, useLibrary } from './storage/useLibrary';
import { ConfirmBar, NameForm } from './InlineForms';

const stepsSummary = (titles: string[]) => titles.join(' → ');
const titlesOf = (r: Recipe) => r.steps.map((s) => registry.get(s.opId)?.title ?? s.opId);

function formatWhen(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

const STATUS_LABEL: Record<HistoryEntry['status'], string> = {
  done: 'Done',
  partial: 'Partly done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

/** Open a recipe in the studio. */
function openRecipe(recipe: Recipe) {
  setPendingRecipe(recipe);
  navigate(homePath());
}

/** Saved recipes and run history, stored in this browser only (IndexedDB). */
export function LibraryPage() {
  const { lib, ready, persistent, recipes, history, settings } = useLibrary({ history: true });
  const [note, setNote] = useState<{ kind: 'ok' | 'warn' | 'error'; text: string } | null>(null);
  const importInput = useRef<HTMLInputElement>(null);
  // Show the toggle's new state at once; the stored setting catches up a moment later.
  const [keepHistory, setKeepHistory] = useState<boolean | null>(null);
  useEffect(() => setKeepHistory(null), [settings.keepHistory]);
  const historyOn = keepHistory ?? settings.keepHistory;
  const [diskOverride, setDiskSetting] = useState<Settings['resultsOnDisk'] | null>(null);
  useEffect(() => setDiskSetting(null), [settings.resultsOnDisk]);
  const diskSetting = diskOverride ?? settings.resultsOnDisk;

  /** The recipe being renamed or about to be deleted, and the history-clear check; one at a time. */
  const [editing, setEditing] = useState<{ id: string; action: 'rename' | 'delete' } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const recipesHeading = useRef<HTMLHeadingElement>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);

  async function rename(r: SavedRecipe, name: string) {
    setEditing(null);
    if (!lib || name === r.name) return;
    try {
      await lib.saveRecipe({ id: r.id, name, steps: r.steps });
      setNote({ kind: 'ok', text: `Renamed to “${name}”.` });
    } catch (err) {
      setNote({ kind: 'error', text: `Could not rename: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  async function remove(r: SavedRecipe) {
    setEditing(null);
    if (!lib) return;
    // The row and its buttons are about to go; keep focus on the page.
    recipesHeading.current?.focus();
    try {
      await lib.deleteRecipe(r.id);
      setNote({ kind: 'ok', text: `Deleted “${r.name}”.` });
    } catch (err) {
      setNote({ kind: 'error', text: `Could not delete: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  async function importFile(file: File) {
    if (!lib) return;
    try {
      const { recipes: imported, skipped } = parseRecipesFile(await file.text(), registry);
      for (const r of imported) await lib.saveRecipe(r);
      const skippedText = skipped.length ? ` Skipped ${skipped.length}: ${skipped.map((s) => `“${s.name}” (${s.reason})`).join('; ')}.` : '';
      setNote({ kind: skipped.length ? 'warn' : 'ok', text: `Imported ${imported.length} workflow${imported.length === 1 ? '' : 's'}.${skippedText}` });
    } catch (err) {
      setNote({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  }

  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <a href={homePath()} onClick={onLinkClick}>All tools</a> <span aria-hidden="true">/</span> Library
      </nav>
      <section className="hero hero-tool">
        <h1>Your library</h1>
        <p className="lead">Saved workflows and recent runs. Everything here is stored in this browser only: nothing is uploaded or synced.</p>
        <p className="muted small" data-testid="shared-site-note">
          On bowo-prasetyo.github.io, Unsent shares its web address with Unsaid, Intact and Plumb, so clearing that site’s data in your browser removes what all four keep
          there, these workflows and runs included. Export keeps a copy of your workflows.
        </p>
      </section>

      {!ready && <p className="muted">Loading your library…</p>}
      {ready && !persistent && (
        <p className="notice notice-warn" role="status">
          This browser is blocking storage (for example in a private window), so workflows and history last only until this page is closed.
        </p>
      )}

      {ready && (
        <div className="library">
          <section className="panel" aria-labelledby="recipes-heading">
            <div className="panel-head">
              <h2 id="recipes-heading" ref={recipesHeading} tabIndex={-1}>Saved workflows</h2>
              <div className="library-actions">
                <button
                  type="button"
                  className="btn btn-link"
                  disabled={recipes.length === 0}
                  onClick={() => downloadBlob(new Blob([exportRecipes(recipes)], { type: 'application/json' }), 'unsent-workflows.json')}
                >
                  Export
                </button>
                <button type="button" className="btn btn-link" onClick={() => importInput.current?.click()}>
                  Import…
                </button>
                <input
                  ref={importInput}
                  type="file"
                  accept=".json,application/json"
                  hidden
                  data-testid="recipes-import"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void importFile(file);
                  }}
                />
              </div>
            </div>
            {note && (
              <p className={`notice notice-${note.kind === 'ok' ? 'ok' : note.kind}`} role="status">
                {note.text}
              </p>
            )}
            {recipes.length === 0 ? (
              <p className="muted">No saved workflows yet. Set up steps in the studio and choose “Save workflow”.</p>
            ) : (
              <ul className="library-list" aria-label="Saved workflows">
                {recipes.map((r) => {
                  const action = editing?.id === r.id ? editing.action : null;
                  const toggle = (a: 'rename' | 'delete') => {
                    setNote(null);
                    setEditing(action === a ? null : { id: r.id, action: a });
                  };
                  return (
                    <li key={r.id} className="library-item">
                      <div className="library-main">
                        <strong>{r.name}</strong>
                        <span className="muted small">{stepsSummary(titlesOf(r))}</span>
                      </div>
                      <div className="row-actions">
                        <button type="button" className="btn btn-primary" onClick={() => openRecipe(r)}>
                          Use
                        </button>
                        <button type="button" className="btn" onClick={() => toggle('rename')} aria-expanded={action === 'rename'} aria-label={`Rename ${r.name}`}>
                          Rename
                        </button>
                        <button type="button" className="btn" onClick={() => toggle('delete')} aria-expanded={action === 'delete'} aria-label={`Delete ${r.name}`}>
                          Delete
                        </button>
                      </div>
                      {action === 'rename' && (
                        <NameForm label="New name" initial={r.name} submitLabel="Rename" onSubmit={(name) => void rename(r, name)} onCancel={() => setEditing(null)} />
                      )}
                      {action === 'delete' && (
                        <ConfirmBar confirmLabel="Yes, delete" onConfirm={() => void remove(r)} onCancel={() => setEditing(null)}>
                          Delete “{r.name}”? This can’t be undone.
                        </ConfirmBar>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="panel" aria-labelledby="storage-heading">
            <div className="panel-head">
              <h2 id="storage-heading">Large batches</h2>
            </div>
            <div className="field">
              <label htmlFor="results-on-disk">Save results in this browser’s storage</label>
              <select
                id="results-on-disk"
                value={diskSetting}
                aria-describedby="results-on-disk-help"
                onChange={(e) => {
                  const value = e.target.value as Settings['resultsOnDisk'];
                  setDiskSetting(value);
                  void lib?.setSettings({ resultsOnDisk: value });
                }}
              >
                <option value="auto">When a batch is large (recommended)</option>
                <option value="always">Always</option>
                <option value="never">Never</option>
              </select>
              <span id="results-on-disk-help" className="field-help">
                Long batches keep their results on your device’s disk instead of in memory, so the tab doesn’t run out of memory. Nothing leaves your device, and results are deleted when you clear them.
              </span>
            </div>
          </section>

          <section className="panel" aria-labelledby="history-heading">
            <div className="panel-head">
              <h2 id="history-heading" ref={historyHeading} tabIndex={-1}>Recent runs</h2>
              <div className="library-actions">
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={historyOn}
                    onChange={(e) => {
                      setKeepHistory(e.target.checked);
                      void lib?.setSettings({ keepHistory: e.target.checked });
                    }}
                  />
                  Keep a history of runs
                </label>
                <button
                  type="button"
                  className="btn btn-link"
                  disabled={history.length === 0}
                  aria-expanded={confirmClear}
                  onClick={() => setConfirmClear((c) => !c)}
                >
                  Clear history
                </button>
              </div>
            </div>
            {confirmClear && history.length > 0 && (
              <ConfirmBar
                confirmLabel="Yes, clear"
                onConfirm={() => {
                  setConfirmClear(false);
                  // The button becomes disabled once the list is empty; keep focus on the section.
                  historyHeading.current?.focus();
                  void lib?.clearHistory();
                }}
                onCancel={() => setConfirmClear(false)}
              >
                Clear all {history.length} run{history.length === 1 ? '' : 's'} from the history?
              </ConfirmBar>
            )}
            <p className="muted small">
              History keeps the settings, file counts and sizes, and up to five file names per run, never the files themselves. The newest 200 runs are kept.
            </p>
            {history.length === 0 ? (
              <p className="muted">{historyOn ? 'No runs yet.' : 'History is off. Runs are not recorded.'}</p>
            ) : (
              <ul className="library-list" aria-label="Recent runs">
                {history.map((h) => (
                  <li key={h.id} className="library-item">
                    <div className="library-main">
                      <span>
                        <strong>{stepsSummary(h.titles)}</strong> <span className={`status status-${h.status}`}>{STATUS_LABEL[h.status]}</span>
                      </span>
                      <span className="muted small">
                        {formatWhen(h.at)} · {h.inputs.count} file{h.inputs.count === 1 ? '' : 's'} ({h.inputs.kinds.map(kindLabel).join(', ')}, {formatBytes(h.inputs.bytes)}) →{' '}
                        {h.outputs.count} file{h.outputs.count === 1 ? '' : 's'} ({formatBytes(h.outputs.bytes)}) · {formatDuration(h.durationMs)}
                        {h.failures > 0 && h.status !== 'failed' && ` · ${h.failures} failed`}
                      </span>
                      <span className="muted small library-names">
                        {h.inputs.names.join(', ')}
                        {h.inputs.count > h.inputs.names.length && ` and ${h.inputs.count - h.inputs.names.length} more`}
                      </span>
                      {h.error && <span className="field-error">{h.error}</span>}
                    </div>
                    <div className="row-actions">
                      <button type="button" className="btn" onClick={() => openRecipe({ id: `history.${h.id}`, name: stepsSummary(h.titles), steps: h.steps })}>
                        Use these settings
                      </button>
                      <button type="button" className="btn btn-icon" aria-label={`Delete run from ${formatWhen(h.at)}`} onClick={() => void lib?.deleteHistory(h.id)}>
                        ×
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </>
  );
}
