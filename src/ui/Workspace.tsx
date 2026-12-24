import { useEffect, useMemo, useRef, useState } from 'react';
import { detectKind, zipEntryNames } from '../core/detect';
import { appName, canHandOff, familyUrl, handOff, receiveFile, takeReceiveToken, type FamilyApp, type HandOffResult } from '../family/handoff';
import { PLUMB_MAX_BYTES, UNSAID_FOR_KIND, UNSAID_MAX_BYTES } from '../family/targets';
import { defaultParams, paramErrors } from '../core/params';
import { acceptsKinds, checkRecipe, isUniversal, runRecipe, type Recipe, type RecipeStep, type RunProgress, type RunResult } from '../core/pipeline';
import { AUDIO_KINDS, IMAGE_KINDS, VIDEO_KINDS, type FileKind, type OperationDef, type OutputKind, type ParamValues, type StudioFile } from '../core/types';
import { tm, tmn } from '../i18n/messages';
import { useLanguage } from '../i18n/i18n';
import { opDescription, opTitle, recipeName, unsaidLinkText } from '../i18n/opText';
import { DropZone } from './DropZone';
import { T } from './T';
import { downloadBlob, formatBytes, kindLabel } from './format';
import { ParamForm } from './ParamForm';
import { PRESET_RECIPES } from './recipes';
import { assess, formatBytesShort, type Assessment, type InputInfo } from '../core/memory';
import { shouldSpill } from '../core/spill';
import { currentBudget, describeInputs } from './preflight';
import { getLibrary, MAX_NAMES, type RunStatus } from './storage/library';
import { takePendingRecipe, useLibrary } from './storage/useLibrary';
import { onLinkClick, setLeaveGuard, withBase } from './router';
import { NameForm } from './InlineForms';
import { hasPagePicker, PagePicker, PageThumb, PdfResultPreview, usePageCount } from './PdfPages';
import { canSaveToFolder, pickFolder, saveToFolder } from './saveToFolder';
import { executor, registry } from './runtime';
import { collectStored, holdStored, releaseStored, spillAvailable, spillSession, startSpillStore } from './spillStore';

/**
 * Whether a run on these inputs should write its results to on-device
 * storage. Results are about as large as the inputs (an extracted ZIP as
 * large as its contents), which is a fair, slightly cautious guess.
 */
async function decideSpill(infos: InputInfo[]): Promise<boolean> {
  if (!spillAvailable()) return false;
  let setting: 'auto' | 'always' | 'never' = 'auto';
  try {
    setting = (await (await getLibrary()).getSettings()).resultsOnDisk ?? 'auto';
  } catch {
    /* Settings unavailable: use the default. */
  }
  const expected = infos.reduce((n, i) => n + (i.kind === 'zip' && i.uncompressed ? i.uncompressed : i.size), 0);
  return shouldSpill(setting, true, expected, currentBudget().bytes);
}

interface Item {
  id: number;
  file: StudioFile;
  /** A Word document (.docx and its kin, which are ZIPs with a word/document.xml part): Intact can edit it. */
  word?: boolean;
}

/** Whether a ZIP is a Word document, for the note that offers to open it in Intact (Unsent itself treats it as a ZIP). */
async function isWordDocument(file: StudioFile): Promise<boolean> {
  if (file.kind !== 'zip') return false;
  return (await zipEntryNames(file.blob))?.includes('word/document.xml') ?? false;
}

/** What a handoff's outcome means for the person who asked for it, or null when the new tab opened. */
export function handOffProblem(result: HandOffResult, app: FamilyApp): string | null {
  if (result === 'blocked') return tm('workspace.popupBlocked', 'Your browser blocked the new tab. Allow pop-ups for this site, or download the file and open it in {{app}}.', { app: appName(app) });
  if (result === 'unsupported') return tm('workspace.cantHandOff', 'This copy of Unsent can’t hand files to {{app}}: download the file and open it there.', { app: appName(app) });
  return null;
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
  useLanguage();
  const [items, setItems] = useState<Item[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [steps, setSteps] = useState<Step[]>(() => (tool ? firstStep(tool, preset) : []));
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [result, setResult] = useState<(RunResult & { inputBytes: number; inputKinds: FileKind[] }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const running = progress !== null;
  /** The step whose operation is being swapped for another. */
  const [changing, setChanging] = useState<number | null>(null);
  /** Whether the current results were downloaded or saved somewhere. */
  const [exported, setExported] = useState(false);
  /** A step heading to focus after the steps change, so keyboard users aren't left on a removed control. */
  const focusAfterRender = useRef<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);

  // Reset when switching between tool pages.
  useEffect(() => {
    setSteps(tool ? firstStep(tool, preset) : []);
    setResult(null);
    setError(null);
    setChanging(null);
  }, [tool, preset]);

  const kinds = items.map((i) => i.file.kind);

  // HEIC photos open only where the browser can decode HEVC (or this build includes a decoder):
  // say so when they are added, not only when a run fails.
  const hasHeic = kinds.includes('heic');
  const [heicUnsupported, setHeicUnsupported] = useState<string | null>(null);
  useEffect(() => {
    if (!hasHeic) return setHeicUnsupported(null);
    let live = true;
    void import('../modules/image/heicSupport').then(async (m) => {
      const ok = await m.canOpenHeic();
      if (live) setHeicUnsupported(ok ? null : m.heicUnsupported());
    });
    return () => {
      live = false;
    };
  }, [hasHeic]);
  const checks = useMemo(() => checkRecipe(registry, steps, kinds), [steps, kinds.join()]);
  const finalKinds: OutputKind[] = steps.length ? (checks[checks.length - 1]?.outputKinds ?? []) : [...new Set(kinds)];
  const recipeOk = steps.length > 0 && checks.every((c) => c.ok);
  const canRun = items.length > 0 && recipeOk && !running;
  const blockedBy = running ? null : runBlocker(items.length, steps, checks, inputLabel);

  async function addFiles(files: File[]) {
    const detected: StudioFile[] = await Promise.all(
      files.map(async (f) => ({ name: f.name, kind: await detectKind(f, f.name), blob: f as Blob, lastModified: f.lastModified })),
    );
    // Unrecognised files are kept too: the universal tools (ZIP, rename, checksums, info) accept them.
    const supported = detected.filter((f) => registry.operationsFor([f.kind]).length > 0);
    setSkipped(detected.filter((f) => !supported.includes(f)).map((f) => f.name));
    const words = await Promise.all(supported.map(isWordDocument));
    setItems((prev) => [...prev, ...supported.map((file, i) => withId({ file, ...(words[i] ? { word: true } : {}) }))]);
    setResult(null);
    setError(null);
  }

  // A file handed over by another app of the family (Unsaid's "Open in Unsent"): see src/family/handoff.ts.
  const [receiving, setReceiving] = useState(false);
  useEffect(() => {
    const token = takeReceiveToken();
    if (!token) return;
    let live = true;
    setReceiving(true);
    void receiveFile('unsent', token).then((file) => {
      if (!live) return;
      setReceiving(false);
      if (file) void latest.current.addFiles([file]);
      else setError(tm('workspace.receiveFailed', 'The file couldn’t be brought over from the other app (its tab may have been closed). Add it here instead.'));
    });
    return () => {
      live = false;
    };
  }, []);
  const [intactProblem, setIntactProblem] = useState<string | null>(null);
  const wordItems = items.filter((i) => i.word);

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
    const step = withId({ opId, params: defaultParams(op.params) });
    setSteps((prev) => [...prev, step]);
    setResult(null);
    focusAfterRender.current = `step-title-${step.id}`;
  }

  /** Swap a step's operation for another, keeping its place in the recipe. Settings start from the new operation's defaults. */
  function replaceStep(id: number, opId: string) {
    const op = registry.require(opId);
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, opId, params: defaultParams(op.params) } : s)));
    setChanging(null);
    setResult(null);
    focusAfterRender.current = `step-title-${id}`;
  }

  /**
   * "Change" on a step. A lone step goes back to the suggestions, which describe
   * each tool; in a longer recipe the step is swapped in place, so the steps
   * around it are kept.
   */
  function startChange(id: number) {
    if (steps.length === 1 && !tool) {
      setSteps([]);
      setResult(null);
      focusAfterRender.current = 'suggestions';
    } else {
      setChanging(id);
    }
  }

  useEffect(() => {
    const id = focusAfterRender.current;
    if (!id) return;
    focusAfterRender.current = null;
    document.getElementById(id)?.focus();
  });

  // Drops anywhere on the page add files, instead of the browser opening the file and losing this page.
  const [pageDrag, setPageDrag] = useState(false);
  const latest = useRef({ addFiles, running });
  latest.current = { addFiles, running };
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setPageDrag(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setPageDrag(false);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = latest.current.running ? 'none' : 'copy';
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      setPageDrag(false);
      if (!hasFiles(e)) return;
      // A drop zone already took it (React handlers run before this window listener).
      const handled = e.defaultPrevented;
      e.preventDefault();
      if (handled || latest.current.running) return;
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) void latest.current.addFiles(files);
    };
    const end = () => {
      depth = 0;
      setPageDrag(false);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    window.addEventListener('dragend', end);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
      window.removeEventListener('dragend', end);
    };
  }, []);

  // Warn before leaving while a run is going or its results haven't been downloaded or saved.
  const unsaved = running || (result !== null && result.outputs.length > 0 && !exported);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ''; // Older browsers need this to show the prompt.
    };
    window.addEventListener('beforeunload', warn);
    // Links and the Back button ask with an in-page dialog (router.ts, LeaveDialog.tsx).
    const removeGuard = setLeaveGuard(() => (latest.current.running ? 'running' : 'unsaved'));
    return () => {
      window.removeEventListener('beforeunload', warn);
      removeGuard();
    };
  }, [unsaved]);

  // Leaving the page mid-run (after confirming) stops the run instead of letting it finish unseen.
  useEffect(() => () => abort.current?.abort(), []);

  // A failed or cancelled run: move focus to the message, where the Cancel button was.
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  // A recipe picked on the Library page ("Use") arrives here.
  useEffect(() => {
    const pendingRecipe = takePendingRecipe();
    if (pendingRecipe && !tool) applyRecipe(pendingRecipe);
  }, []);

  // Memory pre-flight: re-assessed whenever the files or the recipe change.
  const [preflight, setPreflight] = useState<Assessment | null>(null);
  const [willSpill, setWillSpill] = useState(false);
  useEffect(() => {
    if (!recipeOk || items.length === 0) {
      setPreflight(null);
      setWillSpill(false);
      return;
    }
    let live = true;
    void describeInputs(items.map((i) => i.file)).then(async (infos) => {
      const spill = await decideSpill(infos);
      if (!live) return;
      setPreflight(assess(registry, steps, infos, currentBudget(), executor.concurrency ?? 1));
      setWillSpill(spill);
    });
    return () => {
      live = false;
    };
  }, [items, steps, recipeOk]);

  // Results written to on-device storage are deleted as soon as nothing on the page shows or uses them.
  useEffect(() => void startSpillStore(), []);
  const extraStored = useRef<StudioFile[]>([]);
  useEffect(() => {
    if (running) return;
    if (!result) extraStored.current = [];
    void collectStored([...items.map((i) => i.file), ...(result?.outputs ?? []), ...extraStored.current]);
  }, [items, result, running]);

  function applyRecipe(recipe: Recipe) {
    setSteps(recipe.steps.filter((s) => registry.get(s.opId)).map((s) => withId({ opId: s.opId, params: { ...defaultParams(registry.require(s.opId).params), ...s.params } })));
    setResult(null);
  }

  async function run() {
    const controller = new AbortController();
    abort.current = controller;
    setError(null);
    setResult(null);
    setExported(false);
    setChanging(null);
    const files = items.map((i) => i.file);
    const started = performance.now();
    const ranSteps = steps.map(({ opId, params }) => ({ opId, params }));
    let outcome: { status: RunStatus; outputs: StudioFile[]; failures: number; error?: string };
    try {
      setProgress({ step: 0, stepCount: steps.length, done: 0, total: files.length });
      const spill = await decideSpill(await describeInputs(files));
      const res = await holdStored(() =>
        runRecipe(registry, executor, steps, files, {
          signal: controller.signal,
          // The pre-flight check lowers parallelism when files in flight together would not fit in memory.
          concurrency: Math.min(executor.concurrency ?? 1, preflight?.concurrency ?? Infinity),
          onProgress: setProgress,
          spill: spill ? spillSession : undefined,
          release: releaseStored,
        }),
      );
      setResult({ ...res, inputBytes: files.reduce((n, f) => n + f.blob.size, 0), inputKinds: [...new Set(files.map((f) => f.kind))] });
      outcome = {
        status: res.failures.length === 0 ? 'done' : res.outputs.length > 0 ? 'partial' : 'failed',
        outputs: res.outputs,
        failures: res.failures.length,
      };
    } catch (err) {
      const cancelled = err instanceof Error && err.name === 'AbortError';
      const message = cancelled ? tm('workspace.cancelled', 'Cancelled.') : err instanceof Error ? err.message : String(err);
      setError(message);
      outcome = { status: cancelled ? 'cancelled' : 'failed', outputs: [], failures: files.length, error: cancelled ? undefined : message };
    } finally {
      setProgress(null);
      abort.current = null;
    }
    void recordHistory(ranSteps, files, outcome, performance.now() - started);
  }

  const compatibleOps = (forKinds: readonly OutputKind[]) =>
    forKinds.length ? registry.list().filter((op) => acceptsKinds(op, forKinds)) : [];

  return (
    <div className="workspace">
      <section aria-labelledby="files-heading" className="panel">
        <div className="panel-head">
          <h2 id="files-heading">{tm('workspace.filesHeading', '1. Files')}</h2>
          {items.length > 0 && (
            <button type="button" className="btn btn-link" onClick={() => { setItems([]); setResult(null); }} disabled={running}>
              {tm('workspace.clearAll', 'Clear all')}
            </button>
          )}
        </div>
        {items.length === 0 ? (
          <DropZone
            onFiles={addFiles}
            title={inputLabel ? tm('workspace.dropLabel', 'Drop {{what}} here', { what: inputLabel }) : undefined}
            hint={tool ? tm('workspace.dropHint', 'Or choose them from your device. They are processed right here and never uploaded.') : undefined}
            accept={accept}
          />
        ) : (
          <>
            <ul className="file-list" aria-label={tm('workspace.selectedFiles', 'Selected files')}>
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
        {heicUnsupported && (
          <p className="notice notice-warn" role="status" data-testid="heic-unsupported">
            {heicUnsupported}
          </p>
        )}
        {skipped.length > 0 && (
          <p className="notice notice-warn" role="status">
            {tmn('workspace.skipped', 'Skipped {{count}} unsupported file: {{names}}', 'Skipped {{count}} unsupported files: {{names}}', skipped.length, { names: skipped.join(', ') })}
          </p>
        )}
        {receiving && (
          <p className="notice" role="status">
            {tm('workspace.receiving', 'Bringing the file over from the other app…')}
          </p>
        )}
        {wordItems.length > 0 && (
          <div className="notice family-note" data-testid="intact-note">
            <p>
              {wordItems.length === 1 ? (
                <T text={tm('workspace.wordOne', '{{name}} is a Word document.')} p={{ name: <strong>{wordItems[0]!.file.name}</strong> }} />
              ) : (
                tmn('workspace.wordMany', '{{count}} of these is a Word document.', '{{count}} of these are Word documents.', wordItems.length)
              )}{' '}
              <T
                text={tm(
                  'workspace.wordIntact',
                  'To change its text, open it in {{intact}}, the private .docx editor from the same family: nothing you didn’t touch changes, and it never leaves this device either.',
                )}
                p={{ intact: <a href={familyUrl('intact')}>Intact</a> }}
              />
            </p>
            {canHandOff() && (
              <p className="family-actions">
                {wordItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="btn"
                    onClick={() => {
                      const f = item.file;
                      setIntactProblem(handOffProblem(handOff('intact', new File([f.blob], f.name, { type: f.blob.type })), 'intact'));
                    }}
                  >
                    {wordItems.length === 1 ? tm('workspace.editInIntact', 'Edit in Intact') : tm('workspace.editNamedInIntact', 'Edit {{name}} in Intact', { name: item.file.name })}
                  </button>
                ))}
              </p>
            )}
            {intactProblem && <p role="status">{intactProblem}</p>}
          </div>
        )}
      </section>

      <section aria-labelledby="steps-heading" className="panel">
        <div className="panel-head">
          <h2 id="steps-heading">{steps.length > 1 ? tm('workspace.workflowHeading', '2. Workflow') : tm('workspace.operationHeading', '2. Operation')}</h2>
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
                    <h3 id={`step-title-${step.id}`} tabIndex={-1}>{opTitle(op)}</h3>
                    {check?.ok && items.length > 0 && (
                      <span className="muted small">
                        {check.inputKinds.map(kindLabel).join(', ')} → {check.outputKinds.map(kindLabel).join(', ')}
                      </span>
                    )}
                  </div>
                  {!(tool && i === 0) && (
                    <>
                      <button
                        type="button"
                        className="btn btn-link"
                        aria-label={tm('workspace.changeLabel', 'Change operation: {{title}}', { title: opTitle(op) })}
                        aria-expanded={steps.length > 1 ? changing === step.id : undefined}
                        disabled={running}
                        onClick={() => (changing === step.id ? setChanging(null) : startChange(step.id))}
                      >
                        {tm('workspace.change', 'Change')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-icon"
                        aria-label={tm('workspace.removeStep', 'Remove step {{title}}', { title: opTitle(op) })}
                        disabled={running}
                        onClick={() => {
                          setSteps((prev) => prev.filter((s) => s.id !== step.id));
                          if (changing === step.id) setChanging(null);
                          if (steps.length === 1) focusAfterRender.current = 'suggestions';
                        }}
                      >
                        ×
                      </button>
                    </>
                  )}
                </div>
                {changing === step.id && (
                  <ChangeStep
                    current={op}
                    ops={i === 0 ? (items.length ? registry.operationsFor(kinds) : registry.list()) : compatibleOps(checks[i - 1]?.ok ? checks[i - 1]!.outputKinds : [])}
                    onPick={(opId) => replaceStep(step.id, opId)}
                    onCancel={() => {
                      setChanging(null);
                      focusAfterRender.current = `step-title-${step.id}`;
                    }}
                  />
                )}
                <ParamForm
                  opId={op.id}
                  defs={op.params}
                  values={step.params}
                  errors={paramErrors(op.params, step.params, op.id)}
                  disabled={running}
                  inputKinds={items.length > 0 ? (check?.inputKinds ?? []) : []}
                  hiddenKeys={tool && i === 0 && preset ? Object.keys(preset) : []}
                  onChange={(params) => setSteps((prev) => prev.map((s) => (s.id === step.id ? { ...s, params } : s)))}
                />
                {check && !check.ok && items.length > 0 && <p className="field-error">{check.error}</p>}
                {/* Pages can be picked by clicking when this step works on one dropped PDF. With several,
                    the same page numbers apply to each file, so they are typed instead. */}
                {i === 0 && hasPagePicker(op.id) && items.length === 1 && items[0]!.file.kind === 'pdf' && (
                  <PagePicker
                    opId={op.id}
                    params={step.params}
                    file={items[0]!.file}
                    disabled={running}
                    onChange={(params) => setSteps((prev) => prev.map((s) => (s.id === step.id ? { ...s, params } : s)))}
                  />
                )}
                {i === 0 && hasPagePicker(op.id) && items.length > 1 && items.every((it) => it.file.kind === 'pdf') && (
                  <p className="muted small page-picker-note">
                    {tm('workspace.samePages', 'The same page numbers are used for each of the {{n}} files. To pick pages by clicking them, work on one PDF at a time.', { n: items.length })}
                  </p>
                )}
              </li>
            );
          })}
        </ol>

        {steps.length > 0 && (
          <AddStep ops={compatibleOps(finalKinds.length ? finalKinds : (tool?.accepts ?? []))} onAdd={addStep} disabled={running} />
        )}
      </section>

      <section aria-labelledby="run-heading" className="panel">
        <h2 id="run-heading">{tm('workspace.runHeading', '3. Run')}</h2>
        <div className="run-bar">
          {running ? (
            <>
              <Progress progress={progress} />
              <button type="button" className="btn" onClick={() => abort.current?.abort()}>
                {tm('workspace.cancel', 'Cancel')}
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary btn-lg" disabled={!canRun} aria-describedby={blockedBy ? 'run-blocked' : undefined} onClick={run}>
              {items.length > 1 ? tm('workspace.processN', 'Process {{n}} files', { n: items.length }) : tm('workspace.process', 'Process')}
            </button>
          )}
          <span className="privacy-note">
            <LockIcon /> {tm('workspace.runsHere', 'Runs on this device. Nothing is uploaded.')}
          </span>
        </div>
        {blockedBy && (
          <p id="run-blocked" className="run-blocked" data-testid="run-blocked">
            {blockedBy}
          </p>
        )}
        {preflight && !running && <MemoryNotice check={preflight} />}
        {willSpill && !running && !result && (
          <p className="notice" role="status" data-testid="spill-notice">
            {tm(
              'workspace.spillNotice',
              'Results will be saved in this browser’s storage on your device as they are made, instead of being held in memory, so a long batch doesn’t run out of memory. They are deleted when you clear them, or on your next visit if you close the tab first.',
            )}
          </p>
        )}
        {error && (
          <p ref={errorRef} tabIndex={-1} className="notice notice-error" role="alert">
            {error}
          </p>
        )}
        {result && (
          <Results
            result={result}
            onExported={() => setExported(true)}
            onStored={(f) => extraStored.current.push(f)}
            onUseAsInput={() => {
              setItems(result.outputs.map((file) => withId({ file })));
              setSteps(tool ? firstStep(tool, preset) : []);
              setResult(null);
            }}
          />
        )}
      </section>
      {pageDrag && !running && (
        <div className="page-drop" aria-hidden="true">
          <p>{tm('workspace.dropToAdd', 'Drop to add files')}</p>
        </div>
      )}
    </div>
  );
}

/** Why Process can't be pressed yet, in words, or null when it can. */
function runBlocker(fileCount: number, steps: readonly Step[], checks: ReturnType<typeof checkRecipe>, inputLabel?: string): string | null {
  if (fileCount === 0) {
    if (inputLabel) return tm('workspace.blockedLabel', 'Add {{what}} in step 1 to start.', { what: inputLabel });
    return steps.length ? tm('workspace.blockedFiles', 'Add files in step 1 to start.') : tm('workspace.blockedStart', 'Add files in step 1, then choose what to do with them in step 2.');
  }
  if (steps.length === 0) return tm('workspace.blockedChoose', 'Choose what to do with these files in step 2.');
  const bad = checks.findIndex((c) => !c.ok);
  if (bad >= 0) {
    const op = registry.get(steps[bad]!.opId);
    const problem = checks[bad]!.error;
    return op && steps.length > 1
      ? tm('workspace.blockedStepNamed', 'Step {{n}} ({{title}}) needs attention: {{problem}}', { n: bad + 1, title: opTitle(op), problem })
      : tm('workspace.blockedStep', 'Step {{n}} needs attention: {{problem}}', { n: bad + 1, problem });
  }
  return null;
}

/** Choose another operation for a step in a recipe. */
function ChangeStep({ current, ops, onPick, onCancel }: { current: OperationDef; ops: OperationDef[]; onPick: (id: string) => void; onCancel: () => void }) {
  useLanguage();
  const options = ops.some((o) => o.id === current.id) ? ops : [current, ...ops];
  return (
    <div
      className="inline-form change-step"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        }
      }}
    >
      <label className="inline-form-label">
        <span>{tm('workspace.replaceWith', 'Replace with')}</span>
        <select autoFocus value={current.id} onChange={(e) => e.target.value !== current.id && onPick(e.target.value)}>
          {options.map((op) => (
            <option key={op.id} value={op.id}>
              {opTitle(op)}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="btn" onClick={onCancel}>
        {tm('workspace.cancel', 'Cancel')}
      </button>
    </div>
  );
}

/** Adds a run to the history, unless the user turned history off. Never stores file contents. */
async function recordHistory(
  steps: RecipeStep[],
  files: StudioFile[],
  outcome: { status: RunStatus; outputs: StudioFile[]; failures: number; error?: string },
  durationMs: number,
) {
  try {
    const lib = await getLibrary();
    if (!(await lib.getSettings()).keepHistory) return;
    await lib.addHistory({
      at: Date.now(),
      durationMs: Math.round(durationMs),
      steps,
      titles: steps.map((s) => registry.get(s.opId)?.title ?? s.opId),
      inputs: {
        count: files.length,
        bytes: files.reduce((n, f) => n + f.blob.size, 0),
        kinds: [...new Set(files.map((f) => f.kind))],
        names: files.slice(0, MAX_NAMES).map((f) => f.name),
      },
      outputs: { count: outcome.outputs.length, bytes: outcome.outputs.reduce((n, f) => n + f.blob.size, 0) },
      failures: outcome.failures,
      status: outcome.status,
      error: outcome.error,
    });
  } catch {
    /* History is a convenience; never let it break a run. */
  }
}

function MemoryNotice({ check }: { check: Assessment }) {
  useLanguage();
  const budget = formatBytesShort(check.budget.bytes);
  const basis =
    check.budget.basis === 'assumed'
      ? tm('workspace.memoryAssumed', 'This browser doesn’t report memory, so about {{budget}} is assumed.', { budget })
      : tm('workspace.memoryProbable', 'This browser can probably use about {{budget}} on this device.', { budget });
  const reduced = check.concurrency < check.requestedConcurrency;
  const parallel = !reduced
    ? ''
    : ` ${
        check.concurrency === 1
          ? tm('workspace.oneAtATime', 'To stay within memory, files will be processed one at a time instead of {{requested}}.', { requested: check.requestedConcurrency })
          : tm('workspace.fewerAtOnce', 'To stay within memory, at most {{n}} files will be processed at once instead of {{requested}}.', { n: check.concurrency, requested: check.requestedConcurrency })
      }`;
  if (check.canvasTooLarge.length > 0) {
    const first = check.canvasTooLarge[0]!;
    const mp = (n: number) => tm('workspace.megapixels', '{{n}} MP', { n: Math.round(n / 1_000_000) });
    const params = { name: first.name, width: String(first.width), height: String(first.height), size: mp(first.pixels!), max: mp(check.budget.maxCanvasPixels) };
    return (
      <p className="notice notice-error" role="status" data-testid="memory-notice">
        {check.canvasTooLarge.length > 1
          ? tmn(
              'workspace.canvasTooLargeMany',
              '“{{name}}” and {{count}} more are {{width}}×{{height}} pixels ({{size}}), more than this browser can draw ({{max}}), so resizing or converting them will fail here. Try a desktop browser, or remove photo metadata, which doesn’t need to draw the image.',
              '“{{name}}” and {{count}} more are {{width}}×{{height}} pixels ({{size}}), more than this browser can draw ({{max}}), so resizing or converting them will fail here. Try a desktop browser, or remove photo metadata, which doesn’t need to draw the image.',
              check.canvasTooLarge.length - 1,
              params,
            )
          : tm(
              'workspace.canvasTooLarge',
              '“{{name}}” is {{width}}×{{height}} pixels ({{size}}), more than this browser can draw ({{max}}), so resizing or converting it will fail here. Try a desktop browser, or remove photo metadata, which doesn’t need to draw the image.',
              params,
            )}
      </p>
    );
  }
  const peak = formatBytesShort(check.peak);
  if (check.level === 'high') {
    return (
      <p className="notice notice-error" role="status" data-testid="memory-notice">
        {check.largest
          ? tm('workspace.memoryHighFor', 'This job may need about {{peak}} of memory (mostly for “{{name}}”).', { peak, name: check.largest.name })
          : tm('workspace.memoryHigh', 'This job may need about {{peak}} of memory.', { peak })}{' '}
        {basis} {tm('workspace.memoryHighAdvice', 'It may fail or the tab may reload. Try fewer or smaller files, or resize large images first.')}
        {parallel}
      </p>
    );
  }
  if (check.level === 'caution' || reduced) {
    return (
      <p className="notice notice-warn" role="status" data-testid="memory-notice">
        {tm('workspace.memoryCaution', 'This job may use about {{peak}} of memory.', { peak })} {basis} {tm('workspace.memoryCautionAdvice', 'It should work but may be slow.')}
        {parallel}
      </p>
    );
  }
  return null;
}

function FileRow({ file, first, last, disabled, onMove, onRemove }: { file: StudioFile; first: boolean; last: boolean; disabled: boolean; onMove: (d: number) => void; onRemove: () => void }) {
  useLanguage();
  // An SVG is shown as an <img>, where its scripts never run; it needs its media type to be drawn at all.
  const thumbBlob = useMemo(
    () => (file.kind === 'svg' ? new Blob([file.blob], { type: 'image/svg+xml' }) : (IMAGE_KINDS as readonly FileKind[]).includes(file.kind) ? file.blob : null),
    [file.blob, file.kind],
  );
  const thumb = useObjectUrl(thumbBlob);
  // Most browsers can't show HEIC photos (only Safari can); fall back to the type badge.
  const [thumbFailed, setThumbFailed] = useState(false);
  const isPdf = file.kind === 'pdf';
  const { count } = usePageCount(isPdf ? file.blob : null);
  return (
    <li className="file-row">
      <span className="thumb" aria-hidden="true">
        {thumb && !thumbFailed ? (
          <img src={thumb} alt="" onError={() => setThumbFailed(true)} />
        ) : isPdf && count ? (
          <PageThumb blob={file.blob} index={0} width={36} />
        ) : (
          <span className={`thumb-kind kind-${file.kind}`}>{kindLabel(file.kind)}</span>
        )}
      </span>
      <span className="file-name" title={file.name} translate="no">{file.name}</span>
      <span className="muted small nowrap">
        {kindLabel(file.kind)}
        {count ? ` · ${tmn('workspace.pages', '{{count}} page', '{{count}} pages', count)}` : ''} · {formatBytes(file.blob.size)}
      </span>
      <span className="row-actions">
        <button type="button" className="btn btn-icon" aria-label={tm('workspace.moveUp', 'Move {{name}} up', { name: file.name })} disabled={disabled || first} onClick={() => onMove(-1)}>↑</button>
        <button type="button" className="btn btn-icon" aria-label={tm('workspace.moveDown', 'Move {{name}} down', { name: file.name })} disabled={disabled || last} onClick={() => onMove(1)}>↓</button>
        <button type="button" className="btn btn-icon" aria-label={tm('workspace.removeFile', 'Remove {{name}}', { name: file.name })} disabled={disabled} onClick={onRemove}>×</button>
      </span>
    </li>
  );
}

function Suggestions({ kinds, ops, onPick }: { kinds: FileKind[]; ops: OperationDef[]; onPick: (id: string) => void }) {
  useLanguage();
  if (kinds.length === 0)
    return (
      <p id="suggestions" tabIndex={-1} className="muted">
        {tm('workspace.addToSee', 'Add files to see what you can do with them.')}
      </p>
    );
  const specific = ops.filter((op) => !isUniversal(op));
  const general = ops.filter(isUniversal);
  const distinct = [...new Set(kinds)];
  return (
    <div id="suggestions" tabIndex={-1} className="suggestions" aria-label={tm('workspace.suggested', 'Suggested operations')}>
      {specific.length > 0 ? (
        <>
          <p className="muted">{tm('workspace.whatToDo', 'What would you like to do?')}</p>
          <div className="chips">
            {specific.map((op) => (
              <button key={op.id} type="button" className="chip" onClick={() => onPick(op.id)}>
                <strong>{opTitle(op)}</strong>
                <span>{opDescription(op)}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        distinct.length > 1 && (
          <p className="notice">
            {tm('workspace.mixed', 'These files are a mix of {{kinds}}. Tools for a specific type appear when all files are that type.', { kinds: distinct.map(kindLabel).join(', ') })}
          </p>
        )
      )}
      {general.length > 0 && (
        <>
          <p className="muted small chips-heading">{tm('workspace.anyFile', 'For any file')}</p>
          <div className="chips chips-compact">
            {general.map((op) => (
              <button key={op.id} type="button" className="chip" onClick={() => onPick(op.id)} title={opDescription(op)}>
                <strong>{opTitle(op)}</strong>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function AddStep({ ops, onAdd, disabled }: { ops: OperationDef[]; onAdd: (id: string) => void; disabled: boolean }) {
  useLanguage();
  if (ops.length === 0) return null;
  return (
    <label className="add-step">
      <span>{tm('workspace.then', 'Then…')}</span>
      <select value="" disabled={disabled} onChange={(e) => e.target.value && onAdd(e.target.value)} aria-label={tm('workspace.addStep', 'Add a step')}>
        <option value="">{tm('workspace.addStep', 'Add a step')}</option>
        {ops.map((op) => (
          <option key={op.id} value={op.id}>
            {opTitle(op)}
          </option>
        ))}
      </select>
    </label>
  );
}

function RecipeMenu({ steps, onApply, disabled }: { steps: Step[]; onApply: (r: Recipe) => void; disabled: boolean }) {
  useLanguage();
  const { lib, recipes: saved, persistent } = useLibrary();
  const [note, setNote] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const all: Recipe[] = [...PRESET_RECIPES, ...saved];

  async function save(name: string) {
    setNaming(false);
    if (!lib) return;
    try {
      await lib.saveRecipe({ name, steps: steps.map(({ opId, params }) => ({ opId, params })) });
      setNote(persistent ? tm('workspace.savedLibrary', 'Saved in your library.') : tm('workspace.savedVisit', 'Saved for this visit only: this browser is blocking storage.'));
    } catch (err) {
      setNote(tm('workspace.couldNotSave', 'Could not save: {{problem}}', { problem: err instanceof Error ? err.message : String(err) }));
    }
  }

  return (
    <div className="recipe-menu">
      <select
        value=""
        disabled={disabled}
        aria-label={tm('workspace.loadWorkflow', 'Load a workflow')}
        onChange={(e) => {
          const r = all.find((x) => x.id === e.target.value);
          if (r) onApply(r);
        }}
      >
        <option value="">{tm('workspace.loadWorkflowOption', 'Load workflow…')}</option>
        <optgroup label={tm('workspace.presets', 'Presets')}>
          {PRESET_RECIPES.map((r) => <option key={r.id} value={r.id}>{recipeName(r)}</option>)}
        </optgroup>
        {saved.length > 0 && (
          <optgroup label={tm('workspace.saved', 'Saved')}>
            {saved.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </optgroup>
        )}
      </select>
      {steps.length > 0 && (
        <button
          type="button"
          className="btn btn-link"
          aria-expanded={naming}
          onClick={() => {
            setNote(null);
            setNaming((n) => !n);
          }}
          disabled={disabled || !lib}
        >
          {tm('workspace.saveWorkflow', 'Save workflow')}
        </button>
      )}
      <a className="btn btn-link" href={withBase('/library')} onClick={onLinkClick}>
        {tm('workspace.library', 'Library')}
      </a>
      {naming && steps.length > 0 && (
        <NameForm
          label={tm('workspace.workflowName', 'Workflow name')}
          initial={steps.map((s) => opTitle(registry.require(s.opId))).join(' → ')}
          submitLabel={tm('workspace.save', 'Save')}
          onSubmit={(name) => void save(name)}
          onCancel={() => setNaming(false)}
        />
      )}
      {note && <span className="muted small" role="status">{note}</span>}
    </div>
  );
}

function Progress({ progress }: { progress: RunProgress | null }) {
  useLanguage();
  if (!progress) return null;
  const doneInStep = progress.total ? Math.min(progress.total, progress.done + (progress.partial ?? 0)) / progress.total : 0;
  const fraction = (progress.step + doneInStep) / progress.stepCount;
  return (
    <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)} aria-label={tm('workspace.processing', 'Processing')}>
      <div className="progress-bar" style={{ width: `${fraction * 100}%` }} />
      <span className="progress-label">
        {progress.stepCount > 1 && `${tm('workspace.stepOf', 'Step {{n}} of {{total}}', { n: progress.step + 1, total: progress.stepCount })} · `}
        {progress.total > 1 ? `${progress.done}/${progress.total} · ` : ''}
        {Math.floor(fraction * 100)}%
      </span>
    </div>
  );
}

function Results({
  result,
  onUseAsInput,
  onStored,
  onExported,
}: {
  result: RunResult & { inputBytes: number; inputKinds: FileKind[] };
  onUseAsInput: () => void;
  /** Called once results are downloaded or saved, so leaving the page no longer needs a warning. */
  onExported: () => void;
  /** A file this component wrote to storage (the ZIP), so it isn't cleaned up while shown. */
  onStored: (file: StudioFile) => void;
}) {
  useLanguage();
  const [zipping, setZipping] = useState(false);
  // Results appear below the Run button, often off-screen on phones: bring them into view and
  // move focus to their heading so screen readers announce them and keyboard users continue there.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const el = heading.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView?.({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, []);
  const download = (blob: Blob, name: string) => {
    downloadBlob(blob, name);
    onExported();
  };
  const [folderStatus, setFolderStatus] = useState<{ kind: 'busy' | 'ok' | 'error'; text: string } | null>(null);
  // Feature-detected after mount, so the button never flashes in browsers without the API.
  const [folderSupported, setFolderSupported] = useState(false);
  useEffect(() => setFolderSupported(canSaveToFolder()), []);

  async function saveAllToFolder() {
    let dir;
    try {
      dir = await pickFolder();
    } catch (err) {
      setFolderStatus({ kind: 'error', text: tm('workspace.folderOpenFailed', 'Could not open the folder: {{problem}}', { problem: err instanceof Error ? err.message : String(err) }) });
      return;
    }
    if (!dir) return; // cancelled
    const total = result.outputs.length;
    setFolderStatus({ kind: 'busy', text: tm('workspace.savingTo', 'Saving to “{{folder}}”…', { folder: dir.name }) });
    try {
      const { saved, renamed } = await saveToFolder(result.outputs, dir, (n) =>
        setFolderStatus({ kind: 'busy', text: `${tm('workspace.savingTo', 'Saving to “{{folder}}”…', { folder: dir.name })} ${n}/${total}` }),
      );
      onExported();
      setFolderStatus({
        kind: 'ok',
        text:
          tmn('workspace.savedTo', 'Saved {{count}} file to “{{folder}}”.', 'Saved {{count}} files to “{{folder}}”.', saved, { folder: dir.name }) +
          (renamed ? ` ${tmn('workspace.renamed', '{{count}} got a new name because a file with that name already existed.', '{{count}} got a new name because files with those names already existed.', renamed)}` : ''),
      });
    } catch (err) {
      setFolderStatus({ kind: 'error', text: tm('workspace.savingStopped', 'Saving stopped: {{problem}}', { problem: err instanceof Error ? err.message : String(err) }) });
    }
  }
  const outBytes = result.outputs.reduce((n, f) => n + f.blob.size, 0);
  // A size change only means something when the format stays the same (compress, resize);
  // converting CSV to Excel or splitting a PDF changes size for reasons that aren't savings.
  const sameFormat = result.outputs.every((f) => result.inputKinds.includes(f.kind));
  const saved = sameFormat && result.inputBytes > 0 ? 1 - outBytes / result.inputBytes : 0;

  const onDisk = result.outputs.some((f) => f.stored);
  // One text result that Unsaid works on live: offer to open it there (a new tab; this one keeps the results).
  const only = result.outputs.length === 1 ? result.outputs[0]! : null;
  const unsaidPage = only && canHandOff() && only.blob.size <= UNSAID_MAX_BYTES ? (UNSAID_FOR_KIND[only.kind] ?? null) : null;
  // And to edit it as text in Plumb, the family's text editor: any text result (a report, a conversion).
  const forPlumb = !!only && canHandOff() && TEXT_KINDS.includes(only.kind) && only.blob.size <= PLUMB_MAX_BYTES;
  const [unsaidProblem, setUnsaidProblem] = useState<string | null>(null);

  async function downloadZip() {
    setZipping(true);
    try {
      // Built in a worker, streaming; when the results are on disk, the ZIP is written there too.
      const res = await holdStored(() =>
        executor.execute('archive.create', result.outputs, { fileName: 'unsent.zip', level: 'auto' }, new AbortController().signal, undefined, onDisk ? { spill: spillSession } : undefined),
      );
      const zip = res.outputs[0]!;
      if (zip.stored) onStored(zip);
      download(zip.blob, 'unsent.zip');
    } catch (err) {
      setFolderStatus({ kind: 'error', text: tm('workspace.zipFailed', 'Could not build the ZIP: {{problem}}', { problem: err instanceof Error ? err.message : String(err) }) });
    } finally {
      setZipping(false);
    }
  }

  return (
    <div className="results" aria-live="polite">
      <div className="results-head">
        <h3 ref={heading} tabIndex={-1} data-testid="results-heading">
          {result.outputs.length === 0 ? tm('workspace.nothing', 'Nothing was produced') : tmn('workspace.ready', '{{count}} file ready', '{{count}} files ready', result.outputs.length)}
          {result.outputs.length > 0 && (
            <span className="muted small">
              {' '}· {formatBytes(outBytes)}
              {Math.abs(saved) >= 0.01 &&
                ` (${saved > 0 ? tm('workspace.smaller', '{{n}}% smaller', { n: Math.round(saved * 100) }) : tm('workspace.larger', '{{n}}% larger', { n: Math.round(-saved * 100) })})`}
            </span>
          )}
        </h3>
        <div className="results-actions">
          {result.outputs.length > 1 && (
            <button type="button" className="btn btn-primary" onClick={downloadZip} disabled={zipping}>
              {zipping ? tm('workspace.zipping', 'Zipping…') : tm('workspace.downloadAll', 'Download all (ZIP)')}
            </button>
          )}
          {result.outputs.length === 1 && (
            <button type="button" className="btn btn-primary" onClick={() => download(result.outputs[0]!.blob, result.outputs[0]!.name)}>
              {tm('workspace.downloadNamed', 'Download {{name}}', { name: result.outputs[0]!.name })}
            </button>
          )}
          {result.outputs.length > 0 && folderSupported && (
            <button type="button" className="btn" onClick={saveAllToFolder} disabled={folderStatus?.kind === 'busy'}>
              {tm('workspace.saveToFolder', 'Save to folder…')}
            </button>
          )}
          {result.outputs.length > 0 && (
            <button type="button" className="btn" onClick={onUseAsInput}>
              {tm('workspace.useAsInput', 'Use as new input')}
            </button>
          )}
          {unsaidPage && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                const f = result.outputs[0]!;
                setUnsaidProblem(handOffProblem(handOff('unsaid', new File([f.blob], f.name, { type: f.blob.type }), unsaidPage.slug), 'unsaid'));
              }}
            >
              {tm('workspace.openInUnsaid', 'Open in Unsaid')}
            </button>
          )}
          {forPlumb && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                const f = result.outputs[0]!;
                setUnsaidProblem(handOffProblem(handOff('plumb', new File([f.blob], f.name, { type: f.blob.type })), 'plumb'));
              }}
            >
              {tm('workspace.openInPlumb', 'Open in Plumb')}
            </button>
          )}
        </div>
      </div>
      {(unsaidPage || forPlumb) && (
        <p className="muted small" data-testid="unsaid-note">
          {unsaidPage && `${tm('workspace.unsaidNote', '“Open in Unsaid” opens it in Unsaid’s {{title}}, in a new tab, to {{does}}.', unsaidLinkText(only!.kind, unsaidPage))} `}
          {forPlumb && `${tm('workspace.plumbNote', '“Open in Plumb” opens it in Plumb, the family’s text editor, to change it and save it to a file.')} `}
          {tm('workspace.nothingUploaded', 'Nothing is uploaded.')}
        </p>
      )}
      {unsaidProblem && <p className="notice notice-warn" role="status">{unsaidProblem}</p>}
      {onDisk && (
        <p className="muted small" data-testid="results-on-disk">
          {tm('workspace.onDisk', 'Saved in this browser’s storage on your device, not in memory. Deleted when you clear them, or on your next visit if you close the tab first.')}
        </p>
      )}
      {result.outputs.length > 1 && !onDisk && outBytes > currentBudget().bytes * 0.4 && (
        <p className="notice notice-warn" role="status">
          {folderSupported
            ? tm('workspace.bigZipFolder', 'These results add up to {{size}}. A ZIP of them is built in memory and may fail on this device; “Save to folder…” writes them one by one instead.', { size: formatBytes(outBytes) })
            : tm('workspace.bigZip', 'These results add up to {{size}}. A ZIP of them is built in memory and may fail on this device; downloading them one by one is safer.', { size: formatBytes(outBytes) })}
        </p>
      )}
      {folderStatus && (
        <p className={`notice${folderStatus.kind === 'error' ? ' notice-error' : folderStatus.kind === 'ok' ? ' notice-ok' : ''}`} role="status">
          {folderStatus.text}
        </p>
      )}
      {result.warnings.map((w) => <p key={w} className="notice notice-warn">{w}</p>)}
      {result.failures.length > 0 && (
        <div className="notice notice-error">
          <strong>{tmn('workspace.failed', '{{count}} file failed:', '{{count}} files failed:', result.failures.length)}</strong>
          <ul>
            {result.failures.map((f, i) => (
              <li key={i}>
                {/* Errors often name the file themselves; don't repeat it. */}
                <span translate="no">{f.file}</span>: {f.error.startsWith(`"${f.file}": `) ? f.error.slice(f.file.length + 4) : f.error}
              </li>
            ))}
          </ul>
        </div>
      )}
      {result.outputs.length === 1 && <TextPreview file={result.outputs[0]!} />}
      {result.outputs.length === 1 && result.outputs[0]!.kind === 'xlsx' && <SheetPreview file={result.outputs[0]!} />}
      {result.outputs.length === 1 && result.outputs[0]!.kind === 'pdf' && <PdfResultPreview file={result.outputs[0]!} />}
      {result.outputs.length === 1 && (VIDEO_KINDS as readonly FileKind[]).includes(result.outputs[0]!.kind) && <VideoPreview file={result.outputs[0]!} />}
      {result.outputs.length === 1 && (AUDIO_KINDS as readonly FileKind[]).includes(result.outputs[0]!.kind) && <VideoPreview file={result.outputs[0]!} audio />}
      {result.outputs.length > 1 && (
        <ul className="file-list" aria-label={tm('workspace.outputFiles', 'Output files')}>
          {result.outputs.map((f, i) => (
            <li key={i} className="file-row">
              <span className="file-name" title={f.name} translate="no">{f.name}</span>
              <span className="muted small nowrap">{formatBytes(f.blob.size)}</span>
              <button type="button" className="btn btn-link" onClick={() => download(f.blob, f.name)}>{tm('workspace.download', 'Download')}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const TEXT_KINDS: readonly FileKind[] = ['csv', 'json', 'xml', 'yaml', 'markdown', 'text'];


const PREVIEW_BYTES = 64 * 1024;

/** Inline preview of text results (reports, conversions), so small answers need no download. */
/** A merged video, to watch before downloading. Hidden when this browser can't play its format (HEVC in some browsers). */
/** A player for a video or sound result, if the browser can play it (it hides itself otherwise). */
function VideoPreview({ file, audio = false }: { file: StudioFile; audio?: boolean }) {
  useLanguage();
  const url = useObjectUrl(file.blob);
  const [playable, setPlayable] = useState(true);
  if (!url || !playable) return null;
  const label = tm('workspace.preview', 'Preview of {{name}}', { name: file.name });
  return (
    <figure className="preview">
      <figcaption className="muted small">{label}</figcaption>
      {audio ? (
        <audio className="audio-preview" src={url} controls preload="metadata" onError={() => setPlayable(false)} aria-label={label} />
      ) : (
        <video className="video-preview" src={url} controls preload="metadata" playsInline onError={() => setPlayable(false)} aria-label={label} />
      )}
    </figure>
  );
}

function TextPreview({ file }: { file: StudioFile }) {
  useLanguage();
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
        {truncated
          ? tm('workspace.previewFirst', 'Preview of {{name}} (first {{size}})', { name: file.name, size: formatBytes(PREVIEW_BYTES) })
          : tm('workspace.preview', 'Preview of {{name}}', { name: file.name })}
      </figcaption>
      <pre tabIndex={0} aria-label={tm('workspace.preview', 'Preview of {{name}}', { name: file.name })} translate="no">
        {text}
      </pre>
    </figure>
  );
}

const SHEET_PREVIEW_MAX_BYTES = 5 * 1024 * 1024;

/** First rows of each sheet of an Excel result, so it can be checked before downloading. */
function SheetPreview({ file }: { file: StudioFile }) {
  useLanguage();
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
            {sheet.total > 20
              ? tm('workspace.sheetPreviewFirst', 'Preview of sheet “{{name}}” (first 20 of {{rows}} rows)', { name: sheet.name, rows: sheet.total })
              : tm('workspace.sheetPreview', 'Preview of sheet “{{name}}”', { name: sheet.name })}
          </figcaption>
          <div className="table-scroll" tabIndex={0} role="region" aria-label={tm('workspace.sheetPreviewLabel', 'Preview of sheet {{name}}', { name: sheet.name })} translate="no">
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
