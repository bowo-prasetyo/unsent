/**
 * Core types for the operation registry.
 *
 * Every capability in the studio (single-tool pages, drag-and-drop
 * suggestions, batch runs and recipes) is derived from one
 * `OperationDef`. Adding a feature means registering an operation; the UI,
 * batch runner and pipeline type-checker pick it up automatically.
 */

import type { InputInfo } from './memory';

/**
 * A file format. Binary formats are detected from content (magic bytes),
 * never from the extension. Text formats have no reliable signature, so for
 * text the extension is used as a hint and checked against the content
 * (see detect.ts).
 */
export type FileKind =
  | 'pdf'
  | 'png'
  | 'jpeg'
  | 'webp'
  | 'gif'
  | 'bmp'
  | 'avif'
  /** HEIC/HEIF photos, as iPhones take them (HEVC in a HEIF container). Read only. */
  | 'heic'
  /** SVG vector images. Read only: drawn into pixels at the size asked for. */
  | 'svg'
  /** MP4 video (MPEG-4 Part 14), and M4V. */
  | 'mp4'
  /** QuickTime video (.mov), as iPhones and many cameras record. The same box structure as MP4. */
  | 'mov'
  /** MPEG-4 audio (.m4a, .m4b audiobooks): AAC or ALAC sound in the MP4 container, without video. */
  | 'm4a'
  /** MP3 audio. */
  | 'mp3'
  /** WAV audio (RIFF WAVE), usually uncompressed PCM. */
  | 'wav'
  | 'zip'
  /** Excel workbook (Office Open XML). A ZIP inside, recognised by its xl/workbook.xml part. */
  | 'xlsx'
  | 'csv'
  | 'json'
  | 'xml'
  | 'yaml'
  /** Markdown (.md), recognised by its extension: Markdown is plain text with no signature of its own. */
  | 'markdown'
  | 'text'
  /** Any other file. Generic operations (hash, rename, ZIP) still accept it. */
  | 'unknown';

export const ALL_KINDS = [
  'pdf', 'png', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'heic', 'svg', 'mp4', 'mov', 'm4a', 'mp3', 'wav', 'zip', 'xlsx', 'csv', 'json', 'xml', 'yaml', 'markdown', 'text', 'unknown',
] as const satisfies readonly FileKind[];

/** Structured data formats the data module converts between. */
export const DATA_KINDS = ['csv', 'json', 'xml', 'yaml', 'xlsx'] as const satisfies readonly FileKind[];
export type DataKind = (typeof DATA_KINDS)[number];

/**
 * Output kind for operations whose outputs are only known at run time
 * (extracting an archive). Only operations that accept every kind can follow.
 */
export const DYNAMIC = 'dynamic' as const;
export type OutputKind = FileKind | typeof DYNAMIC;

/** Images made of pixels. SVG is drawn into pixels first, so the image operations that can take it list it themselves. */
export const IMAGE_KINDS = ['png', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'heic'] as const satisfies readonly FileKind[];

/** Videos in the MP4/QuickTime family (ISO base media file format). */
export const VIDEO_KINDS = ['mp4', 'mov'] as const satisfies readonly FileKind[];
export type VideoKind = (typeof VIDEO_KINDS)[number];

/** Sound-only files. */
export const AUDIO_KINDS = ['m4a', 'mp3', 'wav'] as const satisfies readonly FileKind[];
export type AudioKind = (typeof AUDIO_KINDS)[number];
export type ImageKind = (typeof IMAGE_KINDS)[number];

/** Image formats the studio can write (PNG/JPEG/WebP via canvas or WASM; AVIF via WASM only). */
export const ENCODABLE_IMAGE_KINDS = ['png', 'jpeg', 'webp', 'avif'] as const satisfies readonly ImageKind[];
export type EncodableImageKind = (typeof ENCODABLE_IMAGE_KINDS)[number];

/** A file flowing through the system. `Blob` is structured-cloneable, so it can cross into workers cheaply. */
export interface StudioFile {
  /** May contain "/" for files that live in folders (e.g. extracted from a ZIP). */
  name: string;
  kind: FileKind;
  blob: Blob;
  /** Modification time in ms since epoch, when known. Preserved into archives. */
  lastModified?: number;
  /**
   * Where this file's bytes live in on-device storage (OPFS) when a long
   * batch spilled its results to disk instead of holding them in memory.
   * The blob then reads from disk; the path is how the app cleans it up.
   */
  stored?: string;
}

/** How an operation maps inputs to outputs. */
export type Cardinality =
  /** Runs once per input file, producing one output each (resize, rotate). */
  | 'each'
  /** Runs once with all input files, producing one output (merge). */
  | 'all-to-one'
  /** Runs once per input file, producing any number of outputs (split). */
  | 'each-to-many'
  /** Runs once with all input files, producing any number of outputs (batch rename). */
  | 'all-to-many';

// ---------------------------------------------------------------------------
// Parameter schema. Small on purpose: it generates forms and validates input.
// ---------------------------------------------------------------------------

interface ParamBase {
  key: string;
  label: string;
  help?: string;
  /**
   * Hide the field when it does not apply, e.g. quality for PNG output.
   * `inputKinds` is what the step will receive (empty before files are added).
   * Hidden params still validate.
   */
  visibleWhen?: (values: ParamValues, inputKinds: readonly OutputKind[]) => boolean;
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
  /** Returns an error message, or null when valid. `values` are the step's other settings, when known. */
  validate?: (value: string, values?: ParamValues) => string | null;
}

/**
 * A small picture chosen by the user, such as a watermark's logo, kept as a
 * `data:` URL so that saved workflows carry it with them. "" = none.
 */
export interface ImageParam extends ParamBase {
  type: 'image';
  default: '';
  /** Largest file accepted, in bytes. */
  maxBytes: number;
  /** Returns an error message, or null when valid. `values` are the step's other settings, when known. */
  validate?: (value: string, values?: ParamValues) => string | null;
}

export type ParamDef = NumberParam | SelectParam | BooleanParam | TextParam | ImageParam;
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
  /**
   * Somewhere to write a large output piece by piece (e.g. a ZIP). In a batch
   * that spills to disk the bytes go straight to on-device storage; otherwise
   * they are collected in memory. Optional so operations work in any context.
   */
  output?: () => Promise<OutputWriter>;
}

/** A sink for an output written in chunks. `write` is synchronous so streaming encoders can call it from callbacks. */
export interface OutputWriter {
  write(chunk: Uint8Array): void;
  /**
   * Write at a byte position, for formats that go back to fill in sizes (MP4). Writing past the
   * end extends the output; writing over earlier bytes replaces them. `write` appends at the end.
   */
  writeAt(chunk: Uint8Array, position: number): void;
  /** Finish and return the bytes written, as a Blob of this MIME type. */
  close(type: string): Promise<Blob>;
  /** Give up and discard what was written. */
  abort(): Promise<void>;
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
  /**
   * Narrows when the operation is suggested for dropped files, for one that
   * would otherwise crowd out a better fit (Combine into one PDF is offered
   * for a mix of PDFs and images, not for PDFs alone, where Merge PDFs is
   * the tool). It stays available on its own page and in recipes.
   */
  suggestWhen?: (kinds: readonly FileKind[]) => boolean;
  params: readonly ParamDef[];
  /**
   * The output kind for a given input kind, used to type-check recipes
   * before anything runs. For `all-to-one` the first input's kind is passed.
   */
  outputKind: (input: FileKind, params: ParamValues) => OutputKind;
  /**
   * Whether this operation needs browser-only APIs (OffscreenCanvas,
   * createImageBitmap). Pure operations can run anywhere, including tests.
   */
  requiresDom?: boolean;
  /**
   * Estimated peak memory (bytes) of ONE invocation with these inputs, for the
   * pre-flight check (core/memory.ts). Omit for the default: three times the
   * input size.
   */
  memory?: (inputs: InputInfo[], params: ParamValues) => number;
  run: (inputs: StudioFile[], params: ParamValues, ctx: RunContext) => Promise<StudioFile[]>;
}
