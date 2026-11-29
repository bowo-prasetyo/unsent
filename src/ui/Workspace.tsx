import { useEffect, useMemo, useRef, useState } from 'react';
import { zipFiles } from '../core/archive';
import { detectKind } from '../core/detect';
import { defaultParams, paramErrors } from '../core/params';
import { acceptsKinds, checkRecipe, isUniversal, runRecipe, type Recipe, type RecipeStep, type RunProgress, type RunResult } from '../core/pipeline';
import { IMAGE_KINDS, type FileKind, type OperationDef, type OutputKind, type ParamValues, type StudioFile } from '../core/types';
import { DropZone } from './DropZone';
import { downloadBlob, formatBytes, kindLabel } from './format';
import { ParamForm } from './ParamForm';
import { PRESET_RECIPES, loadRecipes, saveRecipes } from './recipes';
import { canSaveToFolder, pickFolder, saveToFolder } from './saveToFolder';
import { executor, registry } from './runtime';

interface Item {
  id: number;
  file: StudioFile;
}

interface Step extends RecipeStep {
  id: number;
}

let nextId = 1;
const withId = <T,>(x: T) => ({ ...x, id: nextId++ });

interface Props {
  /** On a tool page the first step is fixed to that operation. */
  tool?: OperationDef;
  /** Settings preset by a landing page; their fields are hidden. */
  preset?: ParamValues;
  /** e.g. "CSV files", for the drop zone. */
  inputLabel?: string;
  accept?: string;
}

const firstStep = (tool: OperationDef, preset: ParamValues = {}): Step[] => [withId({ opId: tool.id, params: { ...defaultParams(tool.params), ...preset } })];

export function Workspace({ tool, preset, inputLabel, accept }: Props) {
  const [items, setItems] = useState<Item[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [steps, setSteps] = useState<Step[]>(() => (tool ? firstStep(tool, preset) : []));
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [result, setResult] = useState<(RunResult & { inputBytes: number; inputKinds: FileKind[] }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const running = progress !== null;

  // Reset when switching between tool pages.
  useEffect(() => {
    setSteps(tool ? firstStep(tool, preset) : []);
    setResult(null);
    setError(null);
  }, [tool, preset]);

  const kinds = items.map((i) => i.file.kind);
  const checks = useMemo(() => checkRecipe(registry, steps, kinds), [steps, kinds.join()]);
  const finalKinds: OutputKind[] = steps.length ? (checks[checks.length - 1]?.outputKinds ?? []) : [...new Set(kinds)];
  const recipeOk = steps.length > 0 && checks.every((c) => c.ok);
  const canRun = items.length > 0 && recipeOk && !running;

  async function addFiles(files: File[]) {
    const detected: StudioFile[] = await Promise.all(
      files.map(async (f) => ({ name: f.name, kind: await detectKind(f, f.name), blob: f as Blob, lastModified: f.lastModified })),
    );
    // Unrecognised files are kept too: the universal tools (ZIP, rename, checksums, info) accept them.
    const supported = detected.filter((f) => registry.operationsFor([f.kind]).length > 0);
    setSkipped(detected.filter((f) => !supported.includes(f)).map((f) => f.name));
    setItems((prev) => [...prev, ...supported.map((file) => withId({ file }))]);
    setResult(null);
    setError(null);
  }

  function moveItem(index: number, delta: number) {
    setItems((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(index + delta, 0, item!);
      return next;
    });
  }

  function addStep(opId: string) {
    const op = registry.require(opId);
    setSteps((prev) => [...prev, withId({ opId, params: defaultParams(op.params) })]);
    setResult(null);
  }

  function applyRecipe(recipe: Recipe) {
    setSteps(recipe.steps.filter((s) => registry.get(s.opId)).map((s) => withId({ opId: s.opId, params: { ...defaultParams(registry.require(s.opId).params), ...s.params } })));
    setResult(null);
  }

  async function run() {
    const controller = new AbortController();
    abort.current = controller;
    setError(null);
    setResult(null);
    const files = items.map((i) => i.file);
    try {
      setProgress({ step: 0, stepCount: steps.length, done: 0, total: files.length });
      const res = await runRecipe(registry, executor, steps, files, {
        signal: controller.signal,
        concurrency: executor.concurrency,
        onProgress: setProgress,
      });
      setResult({ ...res, inputBytes: files.reduce((n, f) => n + f.blob.size, 0), inputKinds: [...new Set(files.map((f) => f.kind))] });
    } catch (err) {
      setError(err instanceof Error && err.name === 'AbortError' ? 'Cancelled.' : err instanceof Error ? err.message : String(err));
    } finally {
      setProgress(null);
      abort.current = null;
    }
  }

  const compatibleOps = (forKinds: readonly OutputKind[]) =>
    forKinds.length ? registry.list().filter((op) => acceptsKinds(op, forKinds)) : [];

  return (
    <div className="workspace">
      <section aria-labelledby="files-heading" className="panel">
        <div className="panel-head">
          <h2 id="files-heading">1. Files</h2>
          {items.length > 0 && (
            <button type="button" className="btn btn-link" onClick={() => { setItems([]); setResult(null); }} disabled={running}>
              Clear all
            </button>
          )}
        </div>
        {items.length === 0 ? (
          <DropZone
            onFiles={addFiles}
            title={inputLabel ? `Drop ${inputLabel} here` : undefined}
            hint={tool ? 'Or choose them from your device. They are processed right here and never uploaded.' : undefined}
            accept={accept}
          />
        ) : (
          <>
            <ul className="file-list" aria-label="Selected files">
              {items.map((item, i) => (
                <FileRow
                  key={item.id}
                  file={item.file}
                  first={i === 0}
                  last={i === items.length - 1}
                  disabled={running}
                  onMove={(d) => moveItem(i, d)}
                  onRemove={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}
                />
              ))}
            </ul>
            <DropZone onFiles={addFiles} compact accept={accept} />
          </>
        )}
        {skipped.length > 0 && (
          <p className="notice notice-warn" role="status">
            Skipped {skipped.length} unsupported file{skipped.length === 1 ? '' : 's'}: {skipped.join(', ')}
          </p>
        )}
      </section>

      <section aria-labelledby="steps-heading" className="panel">
        <div className="panel-head">
          <h2 id="steps-heading">2. {steps.length > 1 ? 'Recipe' : 'Operation'}</h2>
          <RecipeMenu steps={steps} onApply={applyRecipe} disabled={running} />
        </div>

        {steps.length === 0 && (
          <Suggestions kinds={kinds} ops={registry.operationsFor(kinds)} onPick={addStep} />
        )}

        <ol className="steps">
          {steps.map((step, i) => {
            const op = registry.require(step.opId);
            const check = checks[i];
            return (
              <li key={step.id} className={`step${check && !check.ok ? ' step-error' : ''}`}>
                <div className="step-head">
                  <span className="step-index" aria-hidden="true">{i + 1}</span>
                  <div className="step-title">
                    <h3>{op.title}</h3>
                    {check?.ok && items.length > 0 && (
                      <span className="muted small">
                        {check.inputKinds.map(kindLabel).join(', ')} → {check.outputKinds.map(kindLabel).join(', ')}
                      </span>
                    )}
                  </div>
                  {!(tool && i === 0) && (
                    <button type="button" className="btn btn-icon" aria-label={`Remove step ${op.title}`} disabled={running} onClick={() => setSteps((prev) => prev.filter((s) => s.id !== step.id))}>
                      ×
                    </button>
                  )}
                </div>
                <ParamForm
                  defs={op.params}
                  values={step.params}
                  errors={paramErrors(op.params, step.params)}
                  disabled={running}
                  inputKinds={items.length > 0 ? (check?.inputKinds ?? []) : []}
                  hiddenKeys={tool && i === 0 && preset ? Object.keys(preset) : []}
                  onChange={(params) => setSteps((prev) => prev.map((s) => (s.id === step.id ? { ...s, params } : s)))}
                />
                {check && !check.ok && items.length > 0 && <p className="field-error">{check.error}</p>}
              </li>
            );
          })}
        </ol>

        {steps.length > 0 && (
          <AddStep ops={compatibleOps(finalKinds.length ? finalKinds : (tool?.accepts ?? []))} onAdd={addStep} disabled={running} />
        )}
      </section>

      <section aria-labelledby="run-heading" className="panel">
        <h2 id="run-heading">3. Run</h2>
        <div className="run-bar">
          {running ? (
            <>
              <Progress progress={progress} />
              <button type="button" className="btn" onClick={() => abort.current?.abort()}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary btn-lg" disabled={!canRun} onClick={run}>
              {items.length > 1 ? `Process ${items.length} files` : 'Process'}
            </button>
          )}
          <span className="privacy-note">
            <LockIcon /> Runs on this device. Nothing is uploaded.
          </span>
        </div>
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        {result && (
          <Results
            result={result}
            onUseAsInput={() => {
              setItems(result.outputs.map((file) => withId({ file })));
              setSteps(tool ? firstStep(tool, preset) : []);
              setResult(null);
            }}
          />
        )}
      </section>
    </div>
  );
}

function FileRow({ file, first, last, disabled, onMove, onRemove }: { file: StudioFile; first: boolean; last: boolean; disabled: boolean; onMove: (d: number) => void; onRemove: () => void }) {
  const thumb = useObjectUrl((IMAGE_KINDS as readonly FileKind[]).includes(file.kind) ? file.blob : null);
  return (
    <li className="file-row">
      <span className="thumb" aria-hidden="true">
        {thumb ? <img src={thumb} alt="" /> : <span className={`thumb-kind kind-${file.kind}`}>{kindLabel(file.kind)}</span>}
      </span>
      <span className="file-name" title={file.name}>{file.name}</span>
      <span className="muted small nowrap">
        {kindLabel(file.kind)} · {formatBytes(file.blob.size)}
      </span>
      <span className="row-actions">
        <button type="button" className="btn btn-icon" aria-label={`Move ${file.name} up`} disabled={disabled || first} onClick={() => onMove(-1)}>↑</button>
        <button type="button" className="btn btn-icon" aria-label={`Move ${file.name} down`} disabled={disabled || last} onClick={() => onMove(1)}>↓</button>
        <button type="button" className="btn btn-icon" aria-label={`Remove ${file.name}`} disabled={disabled} onClick={onRemove}>×</button>
      </span>
    </li>
  );
}

function Suggestions({ kinds, ops, onPick }: { kinds: FileKind[]; ops: OperationDef[]; onPick: (id: string) => void }) {
  if (kinds.length === 0) return <p className="muted">Add files to see what you can do with them.</p>;
  const specific = ops.filter((op) => !isUniversal(op));
  const general = ops.filter(isUniversal);
  const distinct = [...new Set(kinds)];
  return (
    <div>
      {specific.length > 0 ? (
        <>
          <p className="muted">What would you like to do?</p>
          <div className="chips">
            {specific.map((op) => (
              <button key={op.id} type="button" className="chip" onClick={() => onPick(op.id)}>
                <strong>{op.title}</strong>
                <span>{op.description}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        distinct.length > 1 && (
          <p className="notice">
            These files are a mix of {distinct.map(kindLabel).join(', ')}. Tools for a specific type appear when all files are that type.
          </p>
        )
      )}
      {general.length > 0 && (
        <>
          <p className="muted small chips-heading">For any file</p>
          <div className="chips chips-compact">
            {general.map((op) => (
              <button key={op.id} type="button" className="chip" onClick={() => onPick(op.id)} title={op.description}>
                <strong>{op.title}</strong>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function AddStep({ ops, onAdd, disabled }: { ops: OperationDef[]; onAdd: (id: string) => void; disabled: boolean }) {
  if (ops.length === 0) return null;
  return (
    <label className="add-step">
      <span>Then…</span>
      <select value="" disabled={disabled} onChange={(e) => e.target.value && onAdd(e.target.value)} aria-label="Add a step">
        <option value="">Add a step</option>
        {ops.map((op) => (
          <option key={op.id} value={op.id}>
            {op.title}
          </option>
        ))}
      </select>
    </label>
  );
}

function RecipeMenu({ steps, onApply, disabled }: { steps: Step[]; onApply: (r: Recipe) => void; disabled: boolean }) {
  // Loaded after mount: pre-rendered HTML has no saved recipes, and hydration must match it.
  const [saved, setSaved] = useState<Recipe[]>([]);
  useEffect(() => setSaved(loadRecipes()), []);
  const [note, setNote] = useState<string | null>(null);
  const all = [...PRESET_RECIPES, ...saved];

  function save() {
    const name = window.prompt('Name this recipe', steps.map((s) => registry.require(s.opId).title).join(' → '));
    if (!name?.trim()) return;
    const recipe: Recipe = { id: `user.${Date.now()}`, name: name.trim(), steps: steps.map(({ opId, params }) => ({ opId, params })) };
    const next = [...saved, recipe];
    setSaved(next);
    setNote(saveRecipes(next) ? 'Saved in this browser.' : 'Could not save: browser storage is unavailable.');
  }

  return (
    <div className="recipe-menu">
      <select
        value=""
        disabled={disabled}
        aria-label="Load a recipe"
        onChange={(e) => {
          const r = all.find((x) => x.id === e.target.value);
          if (r) onApply(r);
        }}
      >
        <option value="">Load recipe…</option>
        <optgroup label="Presets">
          {PRESET_RECIPES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </optgroup>
        {saved.length > 0 && (
          <optgroup label="Saved">
            {saved.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </optgroup>
        )}
      </select>
      {steps.length > 0 && (
        <button type="button" className="btn btn-link" onClick={save} disabled={disabled}>
          Save recipe
        </button>
      )}
      {note && <span className="muted small" role="status">{note}</span>}
    </div>
  );
}

function Progress({ progress }: { progress: RunProgress | null }) {
  if (!progress) return null;
  const doneInStep = progress.total ? Math.min(progress.total, progress.done + (progress.partial ?? 0)) / progress.total : 0;
  const fraction = (progress.step + doneInStep) / progress.stepCount;
  return (
    <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)} aria-label="Processing">
      <div className="progress-bar" style={{ width: `${fraction * 100}%` }} />
      <span className="progress-label">
        {progress.stepCount > 1 && `Step ${progress.step + 1} of ${progress.stepCount} · `}
        {progress.total > 1 ? `${progress.done}/${progress.total} · ` : ''}
        {Math.floor(fraction * 100)}%
      </span>
    </div>
  );
}

function Results({ result, onUseAsInput }: { result: RunResult & { inputBytes: number; inputKinds: FileKind[] }; onUseAsInput: () => void }) {
  const [zipping, setZipping] = useState(false);
  const [folderStatus, setFolderStatus] = useState<{ kind: 'busy' | 'ok' | 'error'; text: string } | null>(null);
  // Feature-detected after mount, so the button never flashes in browsers without the API.
  const [folderSupported, setFolderSupported] = useState(false);
  useEffect(() => setFolderSupported(canSaveToFolder()), []);

  async function saveAllToFolder() {
    let dir;
    try {
      dir = await pickFolder();
    } catch (err) {
      setFolderStatus({ kind: 'error', text: `Could not open the folder: ${err instanceof Error ? err.message : String(err)}` });
      return;
    }
    if (!dir) return; // cancelled
    const total = result.outputs.length;
    setFolderStatus({ kind: 'busy', text: `Saving to “${dir.name}”…` });
    try {
      const { saved, renamed } = await saveToFolder(result.outputs, dir, (n) =>
        setFolderStatus({ kind: 'busy', text: `Saving to “${dir.name}”… ${n}/${total}` }),
      );
      setFolderStatus({
        kind: 'ok',
        text: `Saved ${saved} file${saved === 1 ? '' : 's'} to “${dir.name}”.${renamed ? ` ${renamed} got a new name because a file with that name already existed.` : ''}`,
      });
    } catch (err) {
      setFolderStatus({ kind: 'error', text: `Saving stopped: ${err instanceof Error ? err.message : String(err)}` });
    }
  }
  const outBytes = result.outputs.reduce((n, f) => n + f.blob.size, 0);
  // A size change only means something when the format stays the same (compress, resize);
  // converting CSV to Excel or splitting a PDF changes size for reasons that aren't savings.
  const sameFormat = result.outputs.every((f) => result.inputKinds.includes(f.kind));
  const saved = sameFormat && result.inputBytes > 0 ? 1 - outBytes / result.inputBytes : 0;

  async function downloadZip() {
    setZipping(true);
    try {
      downloadBlob(await zipFiles(result.outputs), 'file-studio.zip');
    } finally {
      setZipping(false);
    }
  }

  return (
    <div className="results" aria-live="polite">
      <div className="results-head">
        <h3>
          {result.outputs.length === 0 ? 'Nothing was produced' : `${result.outputs.length} file${result.outputs.length === 1 ? '' : 's'} ready`}
          {result.outputs.length > 0 && (
            <span className="muted small">
              {' '}· {formatBytes(outBytes)}
              {Math.abs(saved) >= 0.01 && ` (${saved > 0 ? `${Math.round(saved * 100)}% smaller` : `${Math.round(-saved * 100)}% larger`})`}
            </span>
          )}
        </h3>
        <div className="results-actions">
          {result.outputs.length > 1 && (
            <button type="button" className="btn btn-primary" onClick={downloadZip} disabled={zipping}>
              {zipping ? 'Zipping…' : 'Download all (ZIP)'}
            </button>
          )}
          {result.outputs.length === 1 && (
            <button type="button" className="btn btn-primary" onClick={() => downloadBlob(result.outputs[0]!.blob, result.outputs[0]!.name)}>
              Download {result.outputs[0]!.name}
            </button>
          )}
          {result.outputs.length > 0 && folderSupported && (
            <button type="button" className="btn" onClick={saveAllToFolder} disabled={folderStatus?.kind === 'busy'}>
              Save to folder…
            </button>
          )}
          {result.outputs.length > 0 && (
            <button type="button" className="btn" onClick={onUseAsInput}>
              Use as new input
            </button>
          )}
        </div>
      </div>
      {folderStatus && (
        <p className={`notice${folderStatus.kind === 'error' ? ' notice-error' : folderStatus.kind === 'ok' ? ' notice-ok' : ''}`} role="status">
          {folderStatus.text}
        </p>
      )}
      {result.warnings.map((w) => <p key={w} className="notice notice-warn">{w}</p>)}
      {result.failures.length > 0 && (
        <div className="notice notice-error">
          <strong>{result.failures.length} file{result.failures.length === 1 ? '' : 's'} failed:</strong>
          <ul>
            {result.failures.map((f, i) => (
              <li key={i}>
                {/* Errors often name the file themselves; don't repeat it. */}
                {f.file}: {f.error.startsWith(`"${f.file}": `) ? f.error.slice(f.file.length + 4) : f.error}
              </li>
            ))}
          </ul>
        </div>
      )}
      {result.outputs.length === 1 && <TextPreview file={result.outputs[0]!} />}
      {result.outputs.length === 1 && result.outputs[0]!.kind === 'xlsx' && <SheetPreview file={result.outputs[0]!} />}
      {result.outputs.length > 1 && (
        <ul className="file-list" aria-label="Output files">
          {result.outputs.map((f, i) => (
            <li key={i} className="file-row">
              <span className="file-name" title={f.name}>{f.name}</span>
              <span className="muted small nowrap">{formatBytes(f.blob.size)}</span>
              <button type="button" className="btn btn-link" onClick={() => downloadBlob(f.blob, f.name)}>Download</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const TEXT_KINDS: readonly FileKind[] = ['csv', 'json', 'xml', 'yaml', 'text'];
const PREVIEW_BYTES = 64 * 1024;

/** Inline preview of text results (reports, conversions), so small answers need no download. */
function TextPreview({ file }: { file: StudioFile }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!TEXT_KINDS.includes(file.kind)) return;
    let live = true;
    void file.blob
      .slice(0, PREVIEW_BYTES)
      .text()
      .then((t) => live && setText(t));
    return () => {
      live = false;
    };
  }, [file]);
  if (text === null) return null;
  const truncated = file.blob.size > PREVIEW_BYTES;
  return (
    <figure className="preview">
      <figcaption className="muted small">
        Preview of {file.name}
        {truncated && ` (first ${formatBytes(PREVIEW_BYTES)})`}
      </figcaption>
      <pre tabIndex={0} aria-label={`Preview of ${file.name}`}>{text}</pre>
    </figure>
  );
}

const SHEET_PREVIEW_MAX_BYTES = 5 * 1024 * 1024;

/** First rows of each sheet of an Excel result, so it can be checked before downloading. */
function SheetPreview({ file }: { file: StudioFile }) {
  const [sheets, setSheets] = useState<{ name: string; rows: (string | number | boolean | null)[][]; total: number }[] | null>(null);
  useEffect(() => {
    if (file.blob.size > SHEET_PREVIEW_MAX_BYTES) return;
    let live = true;
    void (async () => {
      try {
        const { readWorkbook } = await import('../modules/data/xlsx');
        const read = readWorkbook(new Uint8Array(await file.blob.arrayBuffer()));
        if (live) setSheets(read.sheets.map((s) => ({ name: s.name, rows: s.rows.slice(0, 20).map((r) => r.slice(0, 12)), total: s.rows.length })));
      } catch {
        /* A preview is optional. */
      }
    })();
    return () => {
      live = false;
    };
  }, [file]);
  if (!sheets) return null;
  return (
    <>
      {sheets.map((sheet) => (
        <figure className="preview" key={sheet.name}>
          <figcaption className="muted small">
            Preview of sheet “{sheet.name}”{sheet.total > 20 && ` (first 20 of ${sheet.total.toLocaleString('en')} rows)`}
          </figcaption>
          <div className="table-scroll" tabIndex={0} role="region" aria-label={`Preview of sheet ${sheet.name}`}>
            <table className="sheet-table">
              <tbody>
                {sheet.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) =>
                      r === 0 ? (
                        <th key={c} scope="col">{cell === null ? '' : String(cell)}</th>
                      ) : (
                        <td key={c} className={typeof cell === 'number' ? 'num' : undefined}>
                          {cell === null ? '' : String(cell)}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </figure>
      ))}
    </>
  );
}

function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return;
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

const LockIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
    <path d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
  </svg>
);
