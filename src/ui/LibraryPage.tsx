import { useEffect, useRef, useState } from 'react';
import type { Recipe } from '../core/pipeline';
import { downloadBlob, formatBytes, kindLabel } from './format';
import { homePath, navigate, onLinkClick } from './router';
import { registry } from './runtime';
import type { HistoryEntry, SavedRecipe, Settings } from './storage/library';
import { exportRecipes, parseRecipesFile } from './storage/recipesFile';
import { setPendingRecipe, useLibrary } from './storage/useLibrary';
import { ConfirmBar, NameForm } from './InlineForms';
import { tm, tmn } from '../i18n/messages';
import { useLanguage } from '../i18n/i18n';
import { formatDate, formatList, formatNumber } from '../i18n/locale';
import { opTitle } from '../i18n/opText';

const stepsSummary = (titles: string[]) => titles.join(' → ');
const stepTitle = (opId: string, fallback?: string) => {
  const op = registry.get(opId);
  return op ? opTitle(op) : (fallback ?? opId);
};
const titlesOf = (r: Recipe) => r.steps.map((s) => stepTitle(s.opId));
/** A run's step titles in the reader's language; the stored English ones for a tool that is gone. */
const historyTitles = (h: HistoryEntry) => h.steps.map((s, i) => stepTitle(s.opId, h.titles[i]));

const formatWhen = (at: number) => formatDate(at, { dateStyle: 'medium', timeStyle: 'short' });

function formatDuration(ms: number): string {
  if (ms < 1000) return tm('library.duration.ms', '{{ms}} ms', { ms });
  const s = ms / 1000;
  return s < 60
    ? tm('library.duration.seconds', '{{s}} s', { s: formatNumber(s, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })
    : tm('library.duration.minutes', '{{min}} min {{s}} s', { min: Math.floor(s / 60), s: Math.round(s % 60) });
}

function statusLabel(status: HistoryEntry['status']): string {
  switch (status) {
    case 'done':
      return tm('library.status.done', 'Done');
    case 'partial':
      return tm('library.status.partial', 'Partly done');
    case 'failed':
      return tm('library.status.failed', 'Failed');
    default:
      return tm('library.status.cancelled', 'Cancelled');
  }
}

/** Open a recipe in the studio. */
function openRecipe(recipe: Recipe) {
  setPendingRecipe(recipe);
  navigate(homePath());
}

/** Saved recipes and run history, stored in this browser only (IndexedDB). */
export function LibraryPage() {
  const { lib, ready, persistent, recipes, history, settings } = useLibrary({ history: true });
  useLanguage();
  /** Its words are looked up when shown, so they follow a change of language. */
  const [note, setNote] = useState<{ kind: 'ok' | 'warn' | 'error'; text: () => string } | null>(null);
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
      setNote({ kind: 'ok', text: () => tm('library.renamed', 'Renamed to “{{name}}”.', { name }) });
    } catch (err) {
      const problem = err instanceof Error ? err.message : String(err);
      setNote({ kind: 'error', text: () => tm('library.couldNotRename', 'Could not rename: {{problem}}', { problem }) });
    }
  }

  async function remove(r: SavedRecipe) {
    setEditing(null);
    if (!lib) return;
    // The row and its buttons are about to go; keep focus on the page.
    recipesHeading.current?.focus();
    try {
      await lib.deleteRecipe(r.id);
      setNote({ kind: 'ok', text: () => tm('library.deleted', 'Deleted “{{name}}”.', { name: r.name }) });
    } catch (err) {
      const problem = err instanceof Error ? err.message : String(err);
      setNote({ kind: 'error', text: () => tm('library.couldNotDelete', 'Could not delete: {{problem}}', { problem }) });
    }
  }

  async function importFile(file: File) {
    if (!lib) return;
    try {
      const { recipes: imported, skipped } = parseRecipesFile(await file.text(), registry);
      for (const r of imported) await lib.saveRecipe(r);
      const text = () => {
        const done = tmn('library.imported', 'Imported 1 workflow.', 'Imported {{count}} workflows.', imported.length);
        if (!skipped.length) return done;
        const list = skipped.map((s) => tm('library.skippedItem', '“{{name}}” ({{reason}})', { name: s.name, reason: s.reason })).join(tm('library.skippedSeparator', '; '));
        return `${done} ${tmn('library.skipped', 'Skipped 1: {{list}}.', 'Skipped {{count}}: {{list}}.', skipped.length, { list })}`;
      };
      setNote({ kind: skipped.length ? 'warn' : 'ok', text });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setNote({ kind: 'error', text: () => message });
    }
  }

  return (
    <>
      <nav className="breadcrumb" aria-label={tm('landing.breadcrumb', 'Breadcrumb')}>
        <a href={homePath()} onClick={onLinkClick}>{tm('landing.allTools', 'All tools')}</a> <span aria-hidden="true">/</span> {tm('library.crumb', 'Library')}
      </nav>
      <section className="hero hero-tool">
        <h1>{tm('library.title', 'Your library')}</h1>
        <p className="lead">{tm('library.lead', 'Saved workflows and recent runs. Everything here is stored in this browser only: nothing is uploaded or synced.')}</p>
        <p className="muted small" data-testid="shared-site-note">
          {tm('library.sharedSite', 'On bowo-prasetyo.github.io, Unsent shares its web address with Unsaid, Intact and Plumb, so clearing that site’s data in your browser removes what all four keep there, these workflows and runs included. Export keeps a copy of your workflows.')}
        </p>
      </section>

      {!ready && <p className="muted">{tm('library.loading', 'Loading your library…')}</p>}
      {ready && !persistent && (
        <p className="notice notice-warn" role="status">
          {tm('library.noStorage', 'This browser is blocking storage (for example in a private window), so workflows and history last only until this page is closed.')}
        </p>
      )}

      {ready && (
        <div className="library">
          <section className="panel" aria-labelledby="recipes-heading">
            <div className="panel-head">
              <h2 id="recipes-heading" ref={recipesHeading} tabIndex={-1}>{tm('library.saved', 'Saved workflows')}</h2>
              <div className="library-actions">
                <button
                  type="button"
                  className="btn btn-link"
                  disabled={recipes.length === 0}
                  onClick={() => downloadBlob(new Blob([exportRecipes(recipes)], { type: 'application/json' }), 'unsent-workflows.json')}
                >
                  {tm('library.export', 'Export')}
                </button>
                <button type="button" className="btn btn-link" onClick={() => importInput.current?.click()}>
                  {tm('library.import', 'Import…')}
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
                {note.text()}
              </p>
            )}
            {recipes.length === 0 ? (
              <p className="muted">{tm('library.noWorkflows', 'No saved workflows yet. Set up steps in the studio and choose “Save workflow”.')}</p>
            ) : (
              <ul className="library-list" aria-label={tm('library.saved', 'Saved workflows')}>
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
                          {tm('library.use', 'Use')}
                        </button>
                        <button type="button" className="btn" onClick={() => toggle('rename')} aria-expanded={action === 'rename'} aria-label={tm('library.renameNamed', 'Rename {{name}}', { name: r.name })}>
                          {tm('library.rename', 'Rename')}
                        </button>
                        <button type="button" className="btn" onClick={() => toggle('delete')} aria-expanded={action === 'delete'} aria-label={tm('library.deleteNamed', 'Delete {{name}}', { name: r.name })}>
                          {tm('library.delete', 'Delete')}
                        </button>
                      </div>
                      {action === 'rename' && (
                        <NameForm label={tm('library.newName', 'New name')} initial={r.name} submitLabel={tm('library.rename', 'Rename')} onSubmit={(name) => void rename(r, name)} onCancel={() => setEditing(null)} />
                      )}
                      {action === 'delete' && (
                        <ConfirmBar confirmLabel={tm('library.yesDelete', 'Yes, delete')} onConfirm={() => void remove(r)} onCancel={() => setEditing(null)}>
                          {tm('library.confirmDelete', 'Delete “{{name}}”? This can’t be undone.', { name: r.name })}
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
              <h2 id="storage-heading">{tm('library.large.title', 'Large batches')}</h2>
            </div>
            <div className="field">
              <label htmlFor="results-on-disk">{tm('library.large.label', 'Save results in this browser’s storage')}</label>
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
                <option value="auto">{tm('library.large.auto', 'When a batch is large (recommended)')}</option>
                <option value="always">{tm('library.large.always', 'Always')}</option>
                <option value="never">{tm('library.large.never', 'Never')}</option>
              </select>
              <span id="results-on-disk-help" className="field-help">
                {tm('library.large.help', 'Long batches keep their results on your device’s disk instead of in memory, so the tab doesn’t run out of memory. Nothing leaves your device, and results are deleted when you clear them.')}
              </span>
            </div>
          </section>

          <section className="panel" aria-labelledby="history-heading">
            <div className="panel-head">
              <h2 id="history-heading" ref={historyHeading} tabIndex={-1}>{tm('library.recent', 'Recent runs')}</h2>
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
                  {tm('library.keepHistory', 'Keep a history of runs')}
                </label>
                <button
                  type="button"
                  className="btn btn-link"
                  disabled={history.length === 0}
                  aria-expanded={confirmClear}
                  onClick={() => setConfirmClear((c) => !c)}
                >
                  {tm('library.clearHistory', 'Clear history')}
                </button>
              </div>
            </div>
            {confirmClear && history.length > 0 && (
              <ConfirmBar
                confirmLabel={tm('library.yesClear', 'Yes, clear')}
                onConfirm={() => {
                  setConfirmClear(false);
                  // The button becomes disabled once the list is empty; keep focus on the section.
                  historyHeading.current?.focus();
                  void lib?.clearHistory();
                }}
                onCancel={() => setConfirmClear(false)}
              >
                {tmn('library.confirmClear', 'Clear the 1 run from the history?', 'Clear all {{count}} runs from the history?', history.length)}
              </ConfirmBar>
            )}
            <p className="muted small">
              {tm('library.historyKeeps', 'History keeps the settings, file counts and sizes, and up to five file names per run, never the files themselves. The newest {{max}} runs are kept.', { max: 200 })}
            </p>
            {history.length === 0 ? (
              <p className="muted">{historyOn ? tm('library.noRuns', 'No runs yet.') : tm('library.historyOff', 'History is off. Runs are not recorded.')}</p>
            ) : (
              <ul className="library-list" aria-label={tm('library.recent', 'Recent runs')}>
                {history.map((h) => (
                  <li key={h.id} className="library-item">
                    <div className="library-main">
                      <span>
                        <strong>{stepsSummary(historyTitles(h))}</strong> <span className={`status status-${h.status}`}>{statusLabel(h.status)}</span>
                      </span>
                      <span className="muted small">
                        {formatWhen(h.at)} ·{' '}
                        {tmn('library.runInputs', '1 file ({{kinds}}, {{size}})', '{{count}} files ({{kinds}}, {{size}})', h.inputs.count, {
                          kinds: formatList(h.inputs.kinds.map(kindLabel)),
                          size: formatBytes(h.inputs.bytes),
                        })}{' '}
                        → {tmn('library.runOutputs', '1 file ({{size}})', '{{count}} files ({{size}})', h.outputs.count, { size: formatBytes(h.outputs.bytes) })} · {formatDuration(h.durationMs)}
                        {h.failures > 0 && h.status !== 'failed' && ` · ${tmn('library.runFailures', '1 failed', '{{count}} failed', h.failures)}`}
                      </span>
                      <span className="muted small library-names" translate="no">
                        {h.inputs.count > h.inputs.names.length
                          ? tmn('library.namesMore', '{{names}} and 1 more', '{{names}} and {{count}} more', h.inputs.count - h.inputs.names.length, { names: h.inputs.names.join(', ') })
                          : h.inputs.names.join(', ')}
                      </span>
                      {h.error && <span className="field-error">{h.error}</span>}
                    </div>
                    <div className="row-actions">
                      <button type="button" className="btn" onClick={() => openRecipe({ id: `history.${h.id}`, name: stepsSummary(historyTitles(h)), steps: h.steps })}>
                        {tm('library.useSettings', 'Use these settings')}
                      </button>
                      <button type="button" className="btn btn-icon" aria-label={tm('library.deleteRun', 'Delete run from {{when}}', { when: formatWhen(h.at) })} onClick={() => void lib?.deleteHistory(h.id)}>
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
