/**
 * Where Unsent's results go in the other apps of the family. Every Unsaid page here must be listed in
 * family-pages.json (a test checks), so scripts/check-family-links.mjs can check it stays live.
 */
import type { FileKind } from '../core/types';

/** Unsaid's page for a text result, by kind: where "Open in Unsaid" takes it. */
export const UNSAID_FOR_KIND: Partial<Record<FileKind, { slug: string; title: string; does: string }>> = {
  csv: { slug: 'csv-viewer', title: 'CSV viewer', does: 'filter, sort and copy it as a table' },
  json: { slug: 'json-formatter', title: 'JSON formatter', does: 'format it and check it as you type' },
  xml: { slug: 'xml-to-json', title: 'XML to JSON', does: 'turn it into JSON and query it' },
  yaml: { slug: 'yaml-to-json', title: 'YAML to JSON', does: 'turn it into JSON and query it' },
};
/** Unsaid's text boxes take files up to 10 MB (bowo-prasetyo/unsaid, src/ui/textInput.tsx). */
export const UNSAID_MAX_BYTES = 10 * 1024 * 1024;
/** Plumb keeps a handed-over file as a draft in the browser: a generous cap, well under browser storage limits. */
export const PLUMB_MAX_BYTES = 50 * 1024 * 1024;
