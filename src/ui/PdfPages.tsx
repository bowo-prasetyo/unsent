import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ParamValues, StudioFile } from '../core/types';
import { cutsFromRanges, formatPages, formatSelection, listPages, rangeError, rangesFromCuts } from './pageSelection';
import { pageCount, thumbnail } from './pdfPreview';
import { tm, tmn } from '../i18n/messages';
import { useLanguage } from '../i18n/i18n';

/** Operations whose page settings the picker can set by clicking pages. */
export const PAGE_PICKER_OPS = ['pdf.delete-pages', 'pdf.rotate', 'pdf.reorder', 'pdf.split'] as const;
export const hasPagePicker = (opId: string) => (PAGE_PICKER_OPS as readonly string[]).includes(opId);

/** Page count of a PDF, loaded in the background. */
export function usePageCount(blob: Blob | null): { count?: number; error?: string } {
  const [state, setState] = useState<{ count?: number; error?: string }>({});
  useEffect(() => {
    setState({});
    if (!blob) return;
    let live = true;
    pageCount(blob).then(
      (count) => live && setState({ count }),
      (err: unknown) => live && setState({ error: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      live = false;
    };
  }, [blob]);
  return state;
}

/** One page, drawn when it scrolls into view. Decorative: callers label it. */
export function PageThumb({ blob, index, width, rotate = 0 }: { blob: Blob; index: number; width: number; rotate?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setUrl(null);
    setFailed(false);
    const el = ref.current;
    if (!el) return;
    let live = true;
    const load = () =>
      thumbnail(blob, index, width).then(
        (u) => live && setUrl(u),
        () => live && setFailed(true),
      );
    if (typeof IntersectionObserver === 'undefined') {
      void load();
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          void load();
        }
      },
      { rootMargin: '300px' },
    );
    io.observe(el);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [blob, index, width]);
  return (
    <span ref={ref} className={`page-thumb${failed ? ' page-thumb-failed' : ''}`} aria-hidden="true">
      {url && <img src={url} alt="" draggable={false} style={rotate ? { transform: `rotate(${rotate}deg)` } : undefined} />}
    </span>
  );
}

interface PickerProps {
  opId: string;
  params: ParamValues;
  onChange: (params: ParamValues) => void;
  /** The PDF the step works on. */
  file: StudioFile;
  disabled?: boolean;
}

const THUMB = 88;

/**
 * Shows the pages of the PDF and lets people choose pages by clicking them,
 * instead of typing "2, 5-7". It writes the same page-range text as the
 * field above it, which stays editable, so the two always agree.
 */
export function PagePicker({ opId, params, onChange, file, disabled }: PickerProps) {
  const { count, error } = usePageCount(file.blob);
  const pages = String(params.pages ?? '');
  const set = (patch: ParamValues) => onChange({ ...params, ...patch });
  useLanguage();

  // Reorder needs a page list; start from the document as it is.
  useEffect(() => {
    if (opId === 'pdf.reorder' && count && pages.trim() === '') set({ pages: formatPages(range(count)) });
  }, [opId, count]);

  if (error) return <p className="muted small page-picker-note">{tm('pages.loadError', '{{problem}} Type page numbers above instead.', { problem: error })}</p>;
  if (!count) return <p className="muted small page-picker-note" role="status">{tm('pages.loading', 'Loading pages…')}</p>;

  const badRange = rangeError(pages, count);
  const props = { blob: file.blob, count, pages, set, disabled: Boolean(disabled) };
  const body =
    badRange !== null ? (
      <p className="field-error">{badRange}</p>
    ) : opId === 'pdf.delete-pages' ? (
      <DeletePages {...props} />
    ) : opId === 'pdf.rotate' ? (
      <RotatePages {...props} angle={Number(params.angle) || 0} />
    ) : opId === 'pdf.reorder' ? (
      <ReorderPages {...props} />
    ) : opId === 'pdf.split' ? (
      <SplitPages {...props} mode={String(params.mode)} />
    ) : null;
  return (
    <section className="page-picker" aria-label={tm('pages.of', 'Pages of {{name}}', { name: file.name })}>
      {body}
    </section>
  );
}

interface ModeProps {
  blob: Blob;
  count: number;
  pages: string;
  set: (patch: ParamValues) => void;
  disabled: boolean;
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function Head({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-picker-head">
      <p className="small" role="status">
        {children}
      </p>
      {actions && <div className="page-picker-actions">{actions}</div>}
    </div>
  );
}

/** A page that toggles on click. */
function ToggleTile({ blob, index, pressed, label, disabled, onToggle, rotate, className }: { blob: Blob; index: number; pressed: boolean; label: string; disabled: boolean; onToggle: () => void; rotate?: number; className: string }) {
  return (
    <li className={`page-tile ${pressed ? className : ''}`}>
      <button type="button" className="page-button" aria-pressed={pressed} aria-label={label} disabled={disabled} onClick={onToggle}>
        <PageThumb blob={blob} index={index} width={THUMB} rotate={rotate} />
        <span className="page-num" aria-hidden="true">
          {index + 1}
        </span>
      </button>
    </li>
  );
}

function DeletePages({ blob, count, pages, set, disabled }: ModeProps) {
  const selected = new Set(listPages(pages, count) ?? []);
  const toggle = (i: number) => {
    const next = new Set(selected);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    set({ pages: formatSelection(next) });
  };
  return (
    <>
      <Head actions={selected.size > 0 && <button type="button" className="btn btn-link" disabled={disabled} onClick={() => set({ pages: '' })}>{tm('pages.clear', 'Clear')}</button>}>
        {selected.size === 0
          ? tmn('pages.delete.none', 'Click the pages to delete. 1 page.', 'Click the pages to delete. {{count}} pages.', count)
          : selected.size >= count
            ? tm('pages.delete.all', 'Every page is selected, but at least one page must stay.')
            : `${tmn('pages.delete.deleting', 'Deleting 1 page;', 'Deleting {{count}} pages;', selected.size)} ${tmn('pages.delete.stay', '1 page will stay.', '{{count}} pages will stay.', count - selected.size)}`}
      </Head>
      <ol className="page-grid" aria-label={tm('pages.pages', 'Pages')}>
        {range(count).map((i) => (
          <ToggleTile key={i} blob={blob} index={i} pressed={selected.has(i)} label={tm('pages.delete.page', 'Delete page {{n}}', { n: i + 1 })} disabled={disabled} onToggle={() => toggle(i)} className="is-deleted" />
        ))}
      </ol>
    </>
  );
}

function RotatePages({ blob, count, pages, set, disabled, angle }: ModeProps & { angle: number }) {
  const selected = new Set(listPages(pages, count) ?? []);
  const all = selected.size === 0;
  const toggle = (i: number) => {
    const next = new Set(selected);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    // Selecting every page is the same as "all pages": keep the text simple.
    set({ pages: next.size === count ? '' : formatSelection(next) });
  };
  return (
    <>
      <Head actions={!all && <button type="button" className="btn btn-link" disabled={disabled} onClick={() => set({ pages: '' })}>{tm('pages.rotate.allPages', 'All pages')}</button>}>
        {all
          ? tmn('pages.rotate.all', 'Rotating the 1 page.', 'Rotating all {{count}} pages. Click pages to rotate only those.', count)
          : tmn('pages.rotate.some', 'Rotating 1 page of {{total}}.', 'Rotating {{count}} pages of {{total}}.', selected.size, { total: count })}
      </Head>
      <ol className="page-grid" aria-label={tm('pages.pages', 'Pages')}>
        {range(count).map((i) => (
          <ToggleTile
            key={i}
            blob={blob}
            index={i}
            pressed={selected.has(i)}
            label={tm('pages.rotate.page', 'Rotate page {{n}}', { n: i + 1 })}
            disabled={disabled}
            onToggle={() => toggle(i)}
            rotate={all || selected.has(i) ? angle : 0}
            className="is-selected"
          />
        ))}
      </ol>
    </>
  );
}

function ReorderPages({ blob, count, pages, set, disabled }: ModeProps) {
  // Empty text is filled with every page in order (see PagePicker); show that meanwhile, not "all left out".
  const order = pages.trim() === '' ? range(count) : (listPages(pages, count) ?? []);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const write = (next: number[]) => set({ pages: formatPages(next) });
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    const [p] = next.splice(from, 1);
    next.splice(to, 0, p!);
    write(next);
  };
  const leftOut = range(count).filter((p) => !order.includes(p));
  const identity = order.length === count && order.every((p, i) => p === i);
  return (
    <>
      <Head
        actions={
          <>
            <button type="button" className="btn btn-link" disabled={disabled || order.length < 2} onClick={() => write([...order].reverse())}>
              {tm('pages.reorder.reverse', 'Reverse')}
            </button>
            <button type="button" className="btn btn-link" disabled={disabled || identity} onClick={() => write(range(count))}>
              {tm('pages.reorder.reset', 'Reset')}
            </button>
          </>
        }
      >
        {order.length === 0
          ? tm('pages.reorder.none', 'Every page is left out. Add pages back below.')
          : `${tm('pages.reorder.how', 'Drag pages or use the arrows to change the order.')} ${
              order.length === count
                ? tmn('pages.reorder.allKept', 'The 1 page is kept.', 'All {{count}} pages kept.', count)
                : tmn('pages.reorder.someKept', '1 of {{total}} pages kept.', '{{count}} of {{total}} pages kept.', order.length, { total: count })
            }`}
      </Head>
      <ol className="page-grid" aria-label={tm('pages.reorder.order', 'New page order')}>
        {order.map((p, pos) => (
          <li
            key={`${p}-${pos}`}
            className={`page-tile page-tile-sortable${dragging === pos ? ' is-dragging' : ''}${over === pos && dragging !== null && dragging !== pos ? ' is-drop-target' : ''}`}
            draggable={!disabled}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', String(pos));
              setDragging(pos);
            }}
            onDragOver={(e) => {
              if (dragging === null) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setOver(pos);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragging !== null) move(dragging, pos);
              setDragging(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOver(null);
            }}
          >
            <span className="page-frame">
              <PageThumb blob={blob} index={p} width={THUMB} />
              <span className="page-num">{p + 1}</span>
            </span>
            <span className="page-tools">
              <button type="button" className="btn btn-icon btn-small" aria-label={tm('pages.reorder.earlier', 'Move page {{n}} earlier', { n: p + 1 })} disabled={disabled || pos === 0} onClick={() => move(pos, pos - 1)}>
                ←
              </button>
              <button type="button" className="btn btn-icon btn-small" aria-label={tm('pages.reorder.leaveOut', 'Leave out page {{n}}', { n: p + 1 })} disabled={disabled} onClick={() => write(order.filter((_, k) => k !== pos))}>
                ×
              </button>
              <button type="button" className="btn btn-icon btn-small" aria-label={tm('pages.reorder.later', 'Move page {{n}} later', { n: p + 1 })} disabled={disabled || pos === order.length - 1} onClick={() => move(pos, pos + 1)}>
                →
              </button>
            </span>
          </li>
        ))}
      </ol>
      {leftOut.length > 0 && (
        <>
          <p className="muted small page-picker-subhead">{tm('pages.reorder.leftOut', 'Left out')}</p>
          <ol className="page-grid page-grid-muted" aria-label={tm('pages.reorder.leftOutLabel', 'Pages left out')}>
            {leftOut.map((p) => (
              <li key={p} className="page-tile">
                <span className="page-frame">
                  <PageThumb blob={blob} index={p} width={THUMB} />
                  <span className="page-num">{p + 1}</span>
                </span>
                <span className="page-tools">
                  <button type="button" className="btn btn-link btn-small" aria-label={tm('pages.reorder.addBackPage', 'Add page {{n}} back', { n: p + 1 })} disabled={disabled} onClick={() => write([...order, p])}>
                    {tm('pages.reorder.addBack', '+ Add back')}
                  </button>
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}

function SplitPages({ blob, count, pages, set, disabled, mode }: ModeProps & { mode: string }) {
  const every = mode === 'every';
  const cuts = every ? new Set(range(count - 1)) : cutsFromRanges(pages, count);
  const toggle = (after: number) => {
    const next = new Set(cuts ?? []);
    if (next.has(after)) next.delete(after);
    else next.add(after);
    set({ mode: 'ranges', pages: rangesFromCuts(next, count) });
  };
  const parts = cuts ? cuts.size + 1 : 0;
  return (
    <>
      <Head
        actions={
          !every && (
            <button type="button" className="btn btn-link" disabled={disabled} onClick={() => set({ mode: 'every', pages: '' })}>
              {tm('pages.split.everyPage', 'Every page')}
            </button>
          )
        }
      >
        {cuts === null
          ? tm('pages.split.notCuts', 'These ranges skip, repeat or reorder pages, so they can’t be shown as cuts. Click between two pages to start over.')
          : every
            ? tmn('pages.split.every', 'One file per page: 1 file. Click between pages to join them instead.', 'One file per page: {{count}} files. Click between pages to join them instead.', count)
            : parts === 1
              ? tm('pages.split.how', 'Click between two pages to split there.')
              : tmn('pages.split.files', '1 file: {{ranges}}.', '{{count}} files: {{ranges}}.', parts, { ranges: rangesFromCuts(cuts, count) })}
      </Head>
      <ol className="page-grid page-grid-split" aria-label={tm('pages.pages', 'Pages')}>
        {range(count).map((i) => (
          <li key={i} className="page-split-item">
            <span className="page-tile">
              <span className="page-frame">
                <PageThumb blob={blob} index={i} width={THUMB} />
                <span className="page-num">{i + 1}</span>
              </span>
            </span>
            {i < count - 1 && (
              <button
                type="button"
                className={`page-cut${cuts?.has(i) ? ' is-cut' : ''}`}
                aria-pressed={Boolean(cuts?.has(i))}
                aria-label={tm('pages.split.after', 'Split after page {{n}}', { n: i + 1 })}
                title={tm('pages.split.after', 'Split after page {{n}}', { n: i + 1 })}
                disabled={disabled}
                onClick={() => toggle(i)}
              >
                <span aria-hidden="true">✂</span>
              </button>
            )}
          </li>
        ))}
      </ol>
    </>
  );
}

/** The first pages of a PDF result, so it can be checked before downloading. */
export function PdfResultPreview({ file }: { file: StudioFile }) {
  const { count } = usePageCount(file.blob);
  useLanguage();
  if (!count) return null;
  const shown = Math.min(count, 12);
  return (
    <figure className="preview">
      <figcaption className="muted small">
        {count > shown
          ? tmn('pages.preview.some', 'Preview of {{name}}: 1 page', 'Preview of {{name}}: {{count}} pages, first {{shown}} shown', count, { name: file.name, shown })
          : tmn('pages.preview.all', 'Preview of {{name}}: 1 page', 'Preview of {{name}}: {{count}} pages', count, { name: file.name })}
      </figcaption>
      <ol className="page-grid page-grid-preview" aria-label={tm('pages.of', 'Pages of {{name}}', { name: file.name })}>
        {range(shown).map((i) => (
          <li key={i} className="page-tile">
            <span className="page-frame">
              <PageThumb blob={file.blob} index={i} width={THUMB} />
              <span className="page-num">{i + 1}</span>
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}
