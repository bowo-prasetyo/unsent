/**
 * Unsaid, the sister app for text (https://github.com/bowo-prasetyo/unsaid).
 * Unsent works on files; Unsaid works on typed or pasted values, live as
 * you type. Where a page here has a counterpart there, it links to it, and
 * Unsaid's page links back.
 *
 * The links are data in sister-links.json, which Unsaid's CI reads too:
 * scripts/check-sister-links.mjs checks that every page linked here is live
 * in Unsaid, and that every page Unsaid links to exists here.
 */
import SISTER from './sister-links.json';
import { familyUrl } from '../family/handoff';

/** Intact, the family's private .docx editor (a cousin: bowo-prasetyo/intact). */
export const INTACT_URL = familyUrl('intact');

/** Plumb, the family's private text editor (bowo-prasetyo/plumb). */
export const PLUMB_URL = familyUrl('plumb');

export const UNSAID_URL = SISTER.site;

export const unsaidPage = (slug: string) => UNSAID_URL + SISTER.page.replaceAll('{slug}', slug);

export interface UnsaidLink {
  /** Unsaid's page slug. */
  slug: string;
  /** Its title, as Unsaid shows it, for the link text. */
  title: string;
  /** What it does with pasted text; the default suits converters. */
  does?: string;
}

/** Keyed by this app's landing slug. */
export const UNSAID_PAGES: Readonly<Record<string, UnsaidLink>> = SISTER.links;
