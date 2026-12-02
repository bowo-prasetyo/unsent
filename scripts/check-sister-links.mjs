#!/usr/bin/env node
/**
 * Checks the links between Unsent (bowo-prasetyo/unsent) and Unsaid
 * (bowo-prasetyo/unsaid), the sister apps. Each app keeps the pages it links to
 * in the other in a JSON file (the "list"); this script is the same file in
 * both repositories, so copy any change to the other one.
 *
 *   node scripts/check-sister-links.mjs <list.json> [--dist dist]
 *        [--outbound error|warn|skip] [--inbound error|warn|skip]
 *
 * Outbound: every page this app links to is in the sister's live sitemap.xml.
 *   This catches a page the sister renamed or removed after it deployed.
 * Inbound: every page the sister links to here (its list, read from the
 *   sister repository's main branch, or SISTER_REF) is a page in this app's
 *   build (<dist>/<page>.html). Run it after `npm run build`. This catches a
 *   rename here before it merges.
 *
 * No dependencies; Node 22's fetch. In GitHub Actions, problems are also
 * printed as annotations.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const listPath = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const dist = option('dist', 'dist');
const modes = { outbound: option('outbound', 'error'), inbound: option('inbound', 'error') };
for (const [name, mode] of Object.entries(modes)) {
  if (!['error', 'warn', 'skip'].includes(mode)) usage(`--${name} must be error, warn or skip`);
}
if (!listPath) usage('the path of this app’s list is missing');

const ACTIONS = process.env.GITHUB_ACTIONS === 'true';
let failed = false;

function usage(message) {
  console.error(`check-sister-links: ${message}\nUsage: node scripts/check-sister-links.mjs <list.json> [--dist dist] [--outbound error|warn|skip] [--inbound error|warn|skip]`);
  process.exit(2);
}

function report(mode, message) {
  if (mode === 'error') failed = true;
  const level = mode === 'error' ? 'error' : 'warning';
  console.log(ACTIONS ? `::${level}::${message.replaceAll('\n', '%0A')}` : `${level}: ${message}`);
}

/** The list's shape; the unit tests check the same in each app. */
function validate(list, where) {
  const problems = [];
  for (const key of ['sister', 'repo', 'list', 'site', 'page']) if (typeof list[key] !== 'string' || !list[key]) problems.push(`"${key}" is missing`);
  if (typeof list.site === 'string' && !/^https:\/\/.+\/$/.test(list.site)) problems.push('"site" must be an https URL ending in /');
  if (typeof list.page === 'string' && !list.page.includes('{slug}')) problems.push('"page" must contain {slug}');
  if (typeof list.links !== 'object' || list.links === null) problems.push('"links" is missing');
  else for (const [from, link] of Object.entries(list.links)) if (typeof link?.slug !== 'string' || typeof link?.title !== 'string') problems.push(`link "${from}" needs a slug and a title`);
  if (problems.length) {
    console.error(`check-sister-links: ${where} is not a valid list: ${problems.join('; ')}.`);
    process.exit(2);
  }
  return list;
}

const pagePath = (list, slug) => list.page.replaceAll('{slug}', slug);

async function get(url) {
  const response = await fetch(url, { headers: { 'user-agent': 'sister-links-check' } });
  return { status: response.status, text: response.ok ? await response.text() : '' };
}

const own = validate(JSON.parse(readFileSync(listPath, 'utf8')), listPath);
const linkCount = Object.keys(own.links).length;

// --- Outbound: our links against the sister's live sitemap ------------------
if (modes.outbound !== 'skip') {
  const sitemapUrl = `${own.site}sitemap.xml`;
  try {
    const { status, text } = await get(sitemapUrl);
    if (status !== 200) throw new Error(`HTTP ${status}`);
    const live = new Set([...text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]));
    const missing = Object.entries(own.links).filter(([, link]) => !live.has(own.site + pagePath(own, link.slug)));
    for (const [from, link] of missing) {
      report(modes.outbound, `This app's "${from}" links to ${own.sister}'s "${link.slug}", which is not in ${sitemapUrl}. Fix the link in ${listPath}, or, if ${own.sister} has not deployed that page yet, deploy it first.`);
    }
    console.log(`Outbound: ${linkCount - missing.length} of ${linkCount} links to ${own.sister} found in its live sitemap.`);
  } catch (error) {
    report(modes.outbound, `Could not read ${own.sister}'s sitemap (${sitemapUrl}): ${error.message}`);
  }
}

// --- Inbound: the sister's links against this build -------------------------
if (modes.inbound !== 'skip') {
  const ref = process.env.SISTER_REF || 'main';
  const listUrl = `https://raw.githubusercontent.com/${own.repo}/${ref}/${own.list}`;
  try {
    const { status, text } = await get(listUrl);
    if (status === 404) {
      // The sister has no list on that branch yet (it is added in both apps at once).
      report('warn', `${own.sister} has no list at ${listUrl} yet, so its links here were not checked.`);
    } else if (status !== 200) {
      throw new Error(`HTTP ${status}`);
    } else {
      const theirs = validate(JSON.parse(text), listUrl);
      if (!existsSync(dist)) usage(`${dist}/ does not exist: run npm run build first, or pass --inbound skip`);
      const entries = Object.entries(theirs.links);
      const missing = entries.filter(([, link]) => !existsSync(join(dist, `${pagePath(theirs, link.slug)}.html`)));
      for (const [from, link] of missing) {
        report(modes.inbound, `${own.sister}'s "${from}" links to "${link.slug}" here, but this build has no page ${pagePath(theirs, link.slug)}. Keep that page (or redirect it) until ${own.sister} links somewhere else (${own.repo}, ${own.list}).`);
      }
      console.log(`Inbound: ${entries.length - missing.length} of ${entries.length} links from ${own.sister} (${ref}) found in this build.`);
    }
  } catch (error) {
    report(modes.inbound, `Could not read ${own.sister}'s list (${listUrl}): ${error.message}`);
  }
}

process.exit(failed ? 1 : 0);
