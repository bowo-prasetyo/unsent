/**
 * The shared in-memory model for data conversion is plain JSON values.
 * Every format parses into it and serialises from it. These helpers are pure
 * (no parser libraries), so they are cheap to test and safe on the UI thread.
 */

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);

const CANONICAL_NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

/**
 * Conservative typing for text cells (CSV, XML). Only values that survive a
 * round trip unchanged are converted, so "00123" (a ZIP code), "1.50" (a
 * price) and "12345678901234567890" (an ID) stay strings.
 */
export function typeValue(s: string): string | number | boolean {
  if (s === 'true' || s === 'TRUE' || s === 'True') return true;
  if (s === 'false' || s === 'FALSE' || s === 'False') return false;
  if (CANONICAL_NUMBER.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n) && String(n) === s && (!Number.isInteger(n) || Number.isSafeInteger(n))) return n;
  }
  return s;
}

/**
 * Type a whole column at once: numbers only if every non-empty value is a
 * lossless number, booleans only if every one is a boolean. One "00123" in
 * a ZIP-code column keeps the entire column as text, so a column never ends
 * up with mixed types.
 */
export function typeColumn(values: string[]): (string | number | boolean | null)[] {
  const filled = values.filter((v) => v !== '');
  if (filled.length === 0) return values;
  const typed = filled.map(typeValue);
  const allNumbers = typed.every((v) => typeof v === 'number');
  const allBooleans = typed.every((v) => typeof v === 'boolean');
  if (!allNumbers && !allBooleans) return values;
  return values.map((v) => (v === '' ? null : typeValue(v)));
}

/** Put XML attributes ("@name") before child elements, as they appear in the source. */
export function attributesFirst(value: Json): Json {
  if (Array.isArray(value)) return value.map(attributesFirst);
  if (!isObject(value)) return value;
  const entries = Object.entries(value).map(([k, v]) => [k, attributesFirst(v)] as const);
  return Object.fromEntries([...entries.filter(([k]) => k.startsWith('@')), ...entries.filter(([k]) => !k.startsWith('@'))]);
}

/** Apply `typeValue` to every string inside a value. */
export function typeDeep(value: Json): Json {
  if (typeof value === 'string') return typeValue(value);
  if (Array.isArray(value)) return value.map(typeDeep);
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, typeDeep(v)]));
  return value;
}

export type Scalar = string | number | boolean | null;

/**
 * Flatten nested data into dotted column names for tabular output:
 * {a: {b: 1}, tags: ["x", "y"]} -> {"a.b": 1, "tags.0": "x", "tags.1": "y"}.
 * Empty objects/arrays become "{}" / "[]" so nothing silently disappears.
 */
export function flatten(value: Json, prefix = '', out: Record<string, Scalar> = {}): Record<string, Scalar> {
  if (Array.isArray(value) || isObject(value)) {
    const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v] as const) : Object.entries(value);
    if (entries.length === 0) {
      out[prefix || 'value'] = Array.isArray(value) ? '[]' : '{}';
      return out;
    }
    for (const [k, v] of entries) flatten(v, prefix ? `${prefix}.${k}` : k, out);
    return out;
  }
  out[prefix || 'value'] = value;
  return out;
}

/** Reverse of `flatten`: dotted keys become nested objects; all-numeric runs 0..n-1 become arrays. */
export function unflatten(record: Record<string, Json>): JsonObject {
  const root: JsonObject = {};
  for (const [path, v] of Object.entries(record)) {
    const parts = path.split('.');
    let node: JsonObject = root;
    for (const [i, part] of parts.entries()) {
      if (i === parts.length - 1) {
        node[part] = v;
      } else {
        const next = node[part];
        if (!isObject(next)) node[part] = {};
        node = node[part] as JsonObject;
      }
    }
  }
  return arrayify(root) as JsonObject;
}

function arrayify(value: Json): Json {
  if (!isObject(value)) return value;
  const keys = Object.keys(value);
  const converted = Object.fromEntries(keys.map((k) => [k, arrayify(value[k]!)]));
  const isSequence = keys.length > 0 && keys.every((k, i) => k === String(i));
  return isSequence ? keys.map((k) => converted[k]!) : converted;
}

/**
 * Find the table inside a document: an array of records, possibly wrapped in
 * single-key objects as XML and API responses usually are
 * ({catalog: {book: [...]}}). Returns the rows and the path used.
 */
export function findRows(value: Json): { rows: Json[]; path: string } {
  let node = value;
  const path: string[] = [];
  while (isObject(node)) {
    const keys = Object.keys(node).filter((k) => !k.startsWith('@'));
    const arrays = keys.filter((k) => Array.isArray((node as JsonObject)[k]));
    if (arrays.length === 1) {
      path.push(arrays[0]!);
      return { rows: (node as JsonObject)[arrays[0]!] as Json[], path: path.join('.') };
    }
    if (keys.length === 1 && isObject(node[keys[0]!])) {
      path.push(keys[0]!);
      node = node[keys[0]!]!;
      continue;
    }
    break;
  }
  if (Array.isArray(node)) return { rows: node, path: path.join('.') };
  // A single record: one row.
  return { rows: [value], path: '' };
}

/** Turn rows (records, arrays or scalars) into a header + body table. */
export function toTable(rows: Json[]): { columns: string[]; body: Scalar[][]; flattened: boolean } {
  let flattened = false;
  if (rows.every(Array.isArray)) {
    const width = Math.max(0, ...rows.map((r) => (r as Json[]).length));
    const columns = Array.from({ length: width }, (_, i) => `column${i + 1}`);
    const body = (rows as Json[][]).map((r) =>
      columns.map((_, i) => {
        const v = r[i] ?? null;
        if (Array.isArray(v) || isObject(v)) {
          flattened = true;
          return JSON.stringify(v);
        }
        return v;
      }),
    );
    return { columns, body, flattened };
  }
  const records = rows.map((r) => {
    if (isObject(r)) {
      const flat = flatten(r);
      if (Object.values(r).some((v) => Array.isArray(v) || isObject(v))) flattened = true;
      return flat;
    }
    if (Array.isArray(r)) {
      flattened = true;
      return flatten(r);
    }
    return { value: r } as Record<string, Scalar>;
  });
  const columns: string[] = [];
  for (const rec of records) for (const k of Object.keys(rec)) if (!columns.includes(k)) columns.push(k);
  return { columns, body: records.map((rec) => columns.map((c) => rec[c] ?? null)), flattened };
}

/** XML element names: letters, digits, "-", "_", "."; must not start with a digit, "-" or "." or "xml". */
export function xmlName(name: string): string {
  if (name.startsWith('@') || name === '#text') return name;
  let n = name.replace(/[^A-Za-z0-9_.-]/g, '_');
  if (!/^[A-Za-z_]/.test(n) || /^xml/i.test(n)) n = `_${n}`;
  return n;
}

/** Rename keys that are not valid XML names; reports whether any changed. */
export function sanitizeXmlNames(value: Json): { value: Json; renamed: boolean } {
  let renamed = false;
  const walk = (v: Json): Json => {
    if (Array.isArray(v)) return v.map(walk);
    if (!isObject(v)) return v;
    return Object.fromEntries(
      Object.entries(v).map(([k, child]) => {
        const safe = xmlName(k);
        if (safe !== k) renamed = true;
        return [safe, walk(child)];
      }),
    );
  };
  return { value: walk(value), renamed };
}

/**
 * Shape any value into a single-rooted XML document model:
 * - {name: {...}} (one key, not an array) keeps "name" as the root
 * - arrays become <root><item>…</item></root>
 * - anything else is wrapped in <root>
 * Arrays nested directly in arrays are wrapped in <item> elements.
 */
export function toXmlDocument(value: Json, rootName: string): JsonObject {
  const wrapNested = (v: Json): Json => {
    if (Array.isArray(v)) return v.map((x) => (Array.isArray(x) ? { item: wrapNested(x) } : wrapNested(x)));
    if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, c]) => [k, wrapNested(c)]));
    return v;
  };
  const v = wrapNested(value);
  if (isObject(v)) {
    const keys = Object.keys(v);
    if (keys.length === 1 && !Array.isArray(v[keys[0]!]) && !keys[0]!.startsWith('@') && keys[0] !== '#text') return v;
    return { [rootName]: v };
  }
  if (Array.isArray(v)) return { [rootName]: { item: v } };
  return { [rootName]: v };
}
