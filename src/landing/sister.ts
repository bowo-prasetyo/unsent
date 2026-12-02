/**
 * Unsaid, the sister app for text (https://github.com/bowo-prasetyo/tools).
 * Unsent works on files; Unsaid works on typed or pasted values, live as
 * you type. Where a page here has a counterpart there, it links to it, and
 * Unsaid's page links back.
 *
 * The slugs on the right are Unsaid's tool and recipe pages. Keep the two
 * lists in step: Unsaid's list of pages that link here is in its
 * src/ui/sister.tsx.
 */
export const UNSAID_URL = 'https://bowo-prasetyo.github.io/tools/';

export const unsaidPage = (slug: string) => `${UNSAID_URL}${slug}`;

export interface UnsaidLink {
  /** Unsaid's page slug. */
  slug: string;
  /** Its title, as Unsaid shows it, for the link text. */
  title: string;
  /** What it does with pasted text; the default suits converters. */
  does?: string;
}

/** Keyed by this app's landing slug. */
export const UNSAID_PAGES: Readonly<Record<string, UnsaidLink>> = {
  'csv-to-json': { slug: 'csv-to-json', title: 'CSV to JSON' },
  'json-to-csv': { slug: 'json-to-csv', title: 'JSON to CSV' },
  'xml-to-csv': { slug: 'xml-to-csv', title: 'XML to CSV' },
  'yaml-to-csv': { slug: 'yaml-to-csv', title: 'YAML to CSV' },
  'xml-to-json': { slug: 'xml-to-json', title: 'XML to JSON' },
  'json-to-xml': { slug: 'json-to-xml', title: 'JSON to XML' },
  'yaml-to-json': { slug: 'yaml-to-json', title: 'YAML to JSON' },
  'json-to-yaml': { slug: 'json-to-yaml', title: 'JSON to YAML' },
  'json-formatter': { slug: 'json-formatter', title: 'JSON formatter', does: 'formats it as you type' },
  'json-minifier': { slug: 'json-formatter', title: 'JSON formatter', does: 'minifies it as you type' },
  'checksum-calculator': { slug: 'hash-generator', title: 'hash generator', does: 'hashes it as you type' },
  'sha256-checksum': { slug: 'hash-generator', title: 'hash generator', does: 'hashes it as you type' },
  'md5-checksum': { slug: 'hash-generator', title: 'hash generator', does: 'hashes it as you type' },
};
