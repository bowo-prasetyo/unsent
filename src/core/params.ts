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

/** Validate one value; returns an error message or null. */
export function validateParam(def: ParamDef, value: unknown): string | null {
  switch (def.type) {
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${def.label} must be a number`;
      if (def.integer && !Number.isInteger(value)) return `${def.label} must be a whole number`;
      if (def.min !== undefined && value < def.min) return `${def.label} must be at least ${def.min}`;
      if (def.max !== undefined && value > def.max) return `${def.label} must be at most ${def.max}`;
      return null;
    }
    case 'select':
      return typeof value === 'string' && def.options.some((o) => o.value === value)
        ? null
        : `${def.label} must be one of ${def.options.map((o) => o.value).join(', ')}`;
    case 'boolean':
      return typeof value === 'boolean' ? null : `${def.label} must be true or false`;
    case 'text':
      if (typeof value !== 'string') return `${def.label} must be text`;
      return def.validate ? def.validate(value) : null;
  }
}

/**
 * Merge user-supplied values over defaults and validate the result.
 * Unknown keys are dropped so saved recipes stay forward compatible.
 */
export function resolveParams(defs: readonly ParamDef[], input: Partial<ParamValues> = {}): ParamValues {
  const out: ParamValues = {};
  for (const def of defs) {
    const value = input[def.key] ?? def.default;
    const error = validateParam(def, value);
    if (error) throw new ParamError(def.key, error);
    out[def.key] = value;
  }
  return out;
}

/** Validate without throwing; returns a map of key -> message. */
export function paramErrors(defs: readonly ParamDef[], input: ParamValues): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const def of defs) {
    const error = validateParam(def, input[def.key] ?? def.default);
    if (error) errors[def.key] = error;
  }
  return errors;
}
