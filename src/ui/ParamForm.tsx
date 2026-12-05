import { useId } from 'react';
import type { OutputKind, ParamDef, ParamValues } from '../core/types';
import { useLanguage } from '../i18n/i18n';
import { tm } from '../i18n/messages';
import { optionLabel, paramHelp, paramLabel, paramPlaceholder, paramUnit } from '../i18n/opText';

interface Props {
  /** The operation the settings belong to, for their words in the reader's language. */
  opId: string;
  defs: readonly ParamDef[];
  values: ParamValues;
  errors: Record<string, string>;
  onChange: (values: ParamValues) => void;
  disabled?: boolean;
  /** Kinds this step will receive, so input-specific settings can hide. */
  inputKinds?: readonly OutputKind[];
  /** Settings fixed by the page (e.g. "Convert to" on /tools/csv-to-json). */
  hiddenKeys?: readonly string[];
}

/** Renders any operation's settings from its parameter schema. */
export function ParamForm({ opId, defs, values, errors, onChange, disabled, inputKinds = [], hiddenKeys = [] }: Props) {
  useLanguage();
  const visible = defs.filter((d) => !hiddenKeys.includes(d.key) && (!d.visibleWhen || d.visibleWhen(values, inputKinds)));
  if (visible.length === 0) return <p className="muted small">{tm('paramForm.none', 'No settings needed.')}</p>;
  return (
    <div className="param-grid">
      {visible.map((def) => (
        <Field
          key={def.key}
          opId={opId}
          def={def}
          value={values[def.key] ?? def.default}
          error={errors[def.key]}
          disabled={disabled}
          onChange={(v) => onChange({ ...values, [def.key]: v })}
        />
      ))}
    </div>
  );
}

function Field({
  opId,
  def,
  value,
  error,
  disabled,
  onChange,
}: {
  opId: string;
  def: ParamDef;
  value: number | string | boolean;
  error?: string;
  disabled?: boolean;
  onChange: (v: number | string | boolean) => void;
}) {
  const id = useId();
  const helpId = `${id}-help`;
  const label = paramLabel(opId, def);
  const helpText = paramHelp(opId, def);
  const unit = paramUnit(opId, def);
  const describedBy = helpText || error ? helpId : undefined;
  const help = (error || helpText) && (
    <span id={helpId} className={error ? 'field-error' : 'field-help'}>
      {error ?? helpText}
    </span>
  );

  if (def.type === 'boolean') {
    return (
      <div className="field field-checkbox">
        <label htmlFor={id}>
          <input id={id} type="checkbox" checked={Boolean(value)} disabled={disabled} aria-describedby={describedBy} onChange={(e) => onChange(e.target.checked)} />
          {label}
        </label>
        {help}
      </div>
    );
  }

  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {unit ? <span className="muted"> ({unit})</span> : null}
      </label>
      {def.type === 'select' ? (
        <select id={id} value={String(value)} disabled={disabled} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)}>
          {def.options.map((o) => (
            <option key={o.value} value={o.value}>
              {optionLabel(opId, def, o)}
            </option>
          ))}
        </select>
      ) : def.type === 'number' ? (
        <input
          id={id}
          type="number"
          inputMode={def.integer ? 'numeric' : 'decimal'}
          value={Number.isFinite(value) ? String(value) : ''}
          min={def.min}
          max={def.max}
          step={def.step ?? (def.integer ? 1 : 'any')}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value === '' ? Number.NaN : Number(e.target.value))}
        />
      ) : (
        <input
          id={id}
          type="text"
          value={String(value)}
          placeholder={paramPlaceholder(opId, def)}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {help}
    </div>
  );
}
