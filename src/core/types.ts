/**
 * Core types for the operation registry.
 *
 * Every capability in the studio (single-tool pages, drag-and-drop
 * suggestions, batch runs and recipes) is derived from one
 * `OperationDef`. Adding a feature means registering an operation; the UI,
 * batch runner and pipeline type-checker pick it up automatically.
 */

/** A file format detected from content (magic bytes), not from the extension. */
export type FileKind =
  | 'pdf'
  | 'png'
  | 'jpeg'
  | 'webp'
  | 'gif'
  | 'bmp'
  | 'avif'
  | 'zip'
  | 'unknown';

export const IMAGE_KINDS = ['png', 'jpeg', 'webp', 'gif', 'bmp', 'avif'] as const satisfies readonly FileKind[];
export type ImageKind = (typeof IMAGE_KINDS)[number];

/** Image formats that the browser can reliably encode via canvas. */
export const ENCODABLE_IMAGE_KINDS = ['png', 'jpeg', 'webp'] as const satisfies readonly ImageKind[];
export type EncodableImageKind = (typeof ENCODABLE_IMAGE_KINDS)[number];

/** A file flowing through the system. `Blob` is structured-cloneable, so it can cross into workers cheaply. */
export interface StudioFile {
  name: string;
  kind: FileKind;
  blob: Blob;
}

/** How an operation maps inputs to outputs. */
export type Cardinality =
  /** Runs once per input file, producing one output each (resize, rotate). */
  | 'each'
  /** Runs once with all input files, producing one output (merge). */
  | 'all-to-one'
  /** Runs once per input file, producing any number of outputs (split). */
  | 'each-to-many';

// ---------------------------------------------------------------------------
// Parameter schema. Small on purpose: it generates forms and validates input.
// ---------------------------------------------------------------------------

interface ParamBase {
  key: string;
  label: string;
  help?: string;
  /** Hide the field when it does not apply, e.g. quality for PNG output. Hidden params still validate. */
  visibleWhen?: (values: ParamValues) => boolean;
}

export interface NumberParam extends ParamBase {
  type: 'number';
  default: number;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  unit?: string;
}

export interface SelectParam extends ParamBase {
  type: 'select';
  default: string;
  options: readonly { value: string; label: string }[];
}

export interface BooleanParam extends ParamBase {
  type: 'boolean';
  default: boolean;
}

export interface TextParam extends ParamBase {
  type: 'text';
  default: string;
  placeholder?: string;
  /** Returns an error message, or null when valid. */
  validate?: (value: string) => string | null;
}

export type ParamDef = NumberParam | SelectParam | BooleanParam | TextParam;
export type ParamValues = Record<string, number | string | boolean>;

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

export interface RunContext {
  signal: AbortSignal;
  /** Report progress for the current invocation, 0..1. */
  progress: (fraction: number) => void;
  /** Non-fatal notes for the user, e.g. "EXIF metadata was not preserved". */
  warn: (message: string) => void;
}

export interface OperationDef {
  /** Stable id, `<module>.<verb>`. Used in URLs and saved recipes. */
  id: string;
  module: string;
  title: string;
  description: string;
  /** Extra search terms for the tool page and command palette. */
  keywords: readonly string[];
  accepts: readonly FileKind[];
  cardinality: Cardinality;
  /** Minimum number of inputs for one invocation (merge needs 2). */
  minInputs?: number;
  params: readonly ParamDef[];
  /**
   * The output kind for a given input kind, used to type-check recipes
   * before anything runs. For `all-to-one` the first input's kind is passed.
   */
  outputKind: (input: FileKind, params: ParamValues) => FileKind;
  /**
   * Whether this operation needs browser-only APIs (OffscreenCanvas,
   * createImageBitmap). Pure operations can run anywhere, including tests.
   */
  requiresDom?: boolean;
  run: (inputs: StudioFile[], params: ParamValues, ctx: RunContext) => Promise<StudioFile[]>;
}
