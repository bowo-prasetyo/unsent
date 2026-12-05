import { tm } from '../i18n/messages';
import { paramLabel } from '../i18n/opText';
import type { ParamDef, ParamValues } from './types';

export class ParamError extends Error {
  constructor(
    public readonly key: string,
    message: string,
  ) {
    super(message);
    this.name = 'ParamError';
  }
}

export function defaultParams(defs: readonly ParamDef[]): ParamValues {
  return Object.fromEntries(defs.map((d) => [d.key, d.default]));
}

/** Validate one value; returns an error message or null. `opId` names the operation, for its label in the reader's language. */
export function validateParam(def: ParamDef, value: unknown, opId?: string): string | null {
  const label = opId ? paramLabel(opId, def) : def.label;
  switch (def.type) {
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return tm('tools.params.number', '{{label}} must be a number', { label });
      if (def.integer && !Number.isInteger(value)) return tm('tools.params.whole', '{{label}} must be a whole number', { label });
      if (def.min !== undefined && value < def.min) return tm('tools.params.min', '{{label}} must be at least {{min}}', { label, min: def.min });
      if (def.max !== undefined && value > def.max) return tm('tools.params.max', '{{label}} must be at most {{max}}', { label, max: def.max });
      return null;
    }
    case 'select':
      return typeof value === 'string' && def.options.some((o) => o.value === value)
        ? null
        : tm('tools.params.oneOf', '{{label}} must be one of {{values}}', { label, values: def.options.map((o) => o.value).join(', ') });
    case 'boolean':
      return typeof value === 'boolean' ? null : tm('tools.params.onOff', '{{label}} must be true or false', { label });
    case 'text':
      if (typeof value !== 'string') return tm('tools.params.text', '{{label}} must be text', { label });
      return def.validate ? def.validate(value) : null;
  }
}

/**
 * Merge user-supplied values over defaults and validate the result.
 * Unknown keys are dropped so saved recipes stay forward compatible.
 */
export function resolveParams(defs: readonly ParamDef[], input: Partial<ParamValues> = {}, opId?: string): ParamValues {
  const out: ParamValues = {};
  for (const def of defs) {
    const value = input[def.key] ?? def.default;
    const error = validateParam(def, value, opId);
    if (error) throw new ParamError(def.key, error);
    out[def.key] = value;
  }
  return out;
}

/** Validate without throwing; returns a map of key -> message. */
export function paramErrors(defs: readonly ParamDef[], input: ParamValues, opId?: string): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const def of defs) {
    const error = validateParam(def, input[def.key] ?? def.default, opId);
    if (error) errors[def.key] = error;
  }
  return errors;
}
