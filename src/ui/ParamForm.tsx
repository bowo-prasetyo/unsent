import { useId } from 'react';
import type { OutputKind, ParamDef, ParamValues } from '../core/types';

interface Props {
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
export function ParamForm({ defs, values, errors, onChange, disabled, inputKinds = [], hiddenKeys = [] }: Props) {
  const visible = defs.filter((d) => !hiddenKeys.includes(d.key) && (!d.visibleWhen || d.visibleWhen(values, inputKinds)));
  if (visible.length === 0) return <p className="muted small">No settings needed.</p>;
  return (
    <div className="param-grid">
      {visible.map((def) => (
        <Field
          key={def.key}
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
  def,
  value,
  error,
  disabled,
  onChange,
}: {
  def: ParamDef;
  value: number | string | boolean;
  error?: string;
  disabled?: boolean;
  onChange: (v: number | string | boolean) => void;
}) {
  const id = useId();
  const helpId = `${id}-help`;
  const describedBy = def.help || error ? helpId : undefined;
  const help = (error || def.help) && (
    <span id={helpId} className={error ? 'field-error' : 'field-help'}>
      {error ?? def.help}
    </span>
  );

  if (def.type === 'boolean') {
    return (
      <div className="field field-checkbox">
        <label htmlFor={id}>
          <input id={id} type="checkbox" checked={Boolean(value)} disabled={disabled} aria-describedby={describedBy} onChange={(e) => onChange(e.target.checked)} />
          {def.label}
        </label>
        {help}
      </div>
    );
  }

  return (
    <div className="field">
      <label htmlFor={id}>
        {def.label}
        {def.type === 'number' && def.unit ? <span className="muted"> ({def.unit})</span> : null}
      </label>
      {def.type === 'select' ? (
        <select id={id} value={String(value)} disabled={disabled} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)}>
          {def.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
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
          placeholder={def.placeholder}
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
