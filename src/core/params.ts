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

/** A picture setting's value: a base64 `data:` URL of a PNG, JPEG or WebP image. */
export const IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** The size of the file a base64 `data:` URL holds. */
export function dataUrlBytes(url: string): number {
  const comma = url.indexOf(',');
  if (comma < 0) return 0;
  const b64 = url.length - comma - 1;
  const padding = url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0;
  return Math.floor((b64 * 3) / 4) - padding;
}

/** The bytes and MIME type a base64 `data:` URL holds. */
export function dataUrlToBlob(url: string): Blob {
  const m = /^data:([^;,]+);base64,(.*)$/.exec(url);
  if (!m) throw new Error('Not a base64 data URL');
  const bin = atob(m[2]!);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}

export function defaultParams(defs: readonly ParamDef[]): ParamValues {
  return Object.fromEntries(defs.map((d) => [d.key, d.default]));
}

/** Validate one value; returns an error message or null. `opId` names the operation, for its label in the reader's language. */
export function validateParam(def: ParamDef, value: unknown, opId?: string, values?: ParamValues): string | null {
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
      return def.validate ? def.validate(value, values) : null;
    case 'image':
      if (typeof value !== 'string' || (value !== '' && !IMAGE_DATA_URL.test(value))) return tm('tools.params.image', '{{label}} must be a PNG, JPEG or WebP image', { label });
      if (dataUrlBytes(value) > def.maxBytes) return tm('tools.params.imageSize', '{{label}} must be at most {{size}} KB', { label, size: Math.floor(def.maxBytes / 1024) });
      return def.validate ? def.validate(value, values) : null;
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
    const error = validateParam(def, value, opId, { ...defaultParams(defs), ...input } as ParamValues);
    if (error) throw new ParamError(def.key, error);
    out[def.key] = value;
  }
  return out;
}

/** Validate without throwing; returns a map of key -> message. */
export function paramErrors(defs: readonly ParamDef[], input: ParamValues, opId?: string): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const def of defs) {
    const error = validateParam(def, input[def.key] ?? def.default, opId, { ...defaultParams(defs), ...input });
    if (error) errors[def.key] = error;
  }
  return errors;
}
