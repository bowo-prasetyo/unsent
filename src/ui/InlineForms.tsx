import { useEffect, useId, useState, type ReactNode } from 'react';
import { tm } from '../i18n/messages';
import { useLanguage } from '../i18n/i18n';

/**
 * Small in-page replacements for window.prompt and window.confirm: they match
 * the app, work in embedded browsers that block native dialogs, and keep the
 * page usable around them.
 *
 * Both take focus when they open and hand it back to whatever opened them
 * (the button that was pressed) when they close, if that is still on the page.
 */
function useReturnFocus() {
  const [opener] = useState(() => (typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)));
  useEffect(
    () => () => {
      // Runs after this form left the DOM, so focus has fallen back to <body>.
      const active = document.activeElement;
      if (opener?.isConnected && (!active || active === document.body)) opener.focus();
    },
    [opener],
  );
}

const onEscape = (cancel: () => void) => (e: React.KeyboardEvent) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    cancel();
  }
};

/** Asks for a name, e.g. when saving or renaming a recipe. */
export function NameForm({
  label,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  label: string;
  initial: string;
  submitLabel: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  useReturnFocus();
  useLanguage();
  const id = useId();
  const [name, setName] = useState(initial);
  return (
    <form
      className="inline-form"
      aria-label={label}
      onKeyDown={onEscape(onCancel)}
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSubmit(name.trim());
      }}
    >
      <label htmlFor={id} className="inline-form-label">
        {label}
      </label>
      <input id={id} type="text" value={name} autoFocus onFocus={(e) => e.currentTarget.select()} onChange={(e) => setName(e.target.value)} maxLength={120} />
      <button type="submit" className="btn btn-primary" disabled={!name.trim()}>
        {submitLabel}
      </button>
      <button type="button" className="btn" onClick={onCancel}>
        {tm('common.cancel', 'Cancel')}
      </button>
    </form>
  );
}

/** Asks to confirm a destructive action. Focus starts on Cancel, the safe choice. */
export function ConfirmBar({
  children,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useReturnFocus();
  useLanguage();
  const id = useId();
  return (
    <div className="inline-form inline-confirm" role="group" aria-labelledby={id} onKeyDown={onEscape(onCancel)}>
      <span id={id} className="inline-form-label">
        {children}
      </span>
      <button type="button" className="btn btn-danger" onClick={onConfirm}>
        {confirmLabel}
      </button>
      <button type="button" className="btn" autoFocus onClick={onCancel}>
        {tm('common.cancel', 'Cancel')}
      </button>
    </div>
  );
}
