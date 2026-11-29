import { useRef, useState } from 'react';

interface Props {
  onFiles: (files: File[]) => void;
  compact?: boolean;
  hint?: string;
  /** Main line, e.g. "Drop CSV files here". */
  title?: string;
  /** File picker filter. Only narrows the picker; dropped files are never refused. */
  accept?: string;
}

/** Accepts drops anywhere in the zone, or a click to pick files. */
export function DropZone({ onFiles, compact, hint, title, accept }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  return (
    <div
      className={`dropzone${over ? ' dropzone-over' : ''}${compact ? ' dropzone-compact' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const files = [...e.dataTransfer.files];
        if (files.length) onFiles(files);
      }}
    >
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={accept}
        data-testid="file-input"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
      {compact ? (
        <button type="button" className="btn btn-ghost" onClick={() => input.current?.click()}>
          + Add more files
        </button>
      ) : (
        <>
          <svg className="dropzone-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 16V4m0 0-4 4m4-4 4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <p className="dropzone-title">{title ?? 'Drop files here'}</p>
          <p className="muted">{hint ?? 'Any files: PDFs, images, ZIPs, CSV, JSON and more. We’ll show what you can do.'}</p>
          <button type="button" className="btn btn-primary" onClick={() => input.current?.click()}>
            Choose files
          </button>
        </>
      )}
    </div>
  );
}
