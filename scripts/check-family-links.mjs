#!/usr/bin/env node
/**
 * Checks the links and handoffs between the family's four apps: Unsent, Unsaid, Intact and Plumb,
 * all on https://bowo-prasetyo.github.io. Each app lists the family pages it links or hands files to
 * in family-pages.json; this script is the same file in all four repositories, so copy any change.
 *
 *   node check-family-links.mjs <family-pages.json> [--dist dist]
 *        [--outbound error|warn|skip] [--inbound error|warn|skip]
 *
 * Outbound: every page this app lists answers on the live site. This catches a page another app
 *   renamed or removed after it deployed.
 * Inbound: every page the other apps list for this one (their lists, read from each repository's
 *   main branch, or SISTER_REF) is a page in this app's build. Run it after the build. This catches a
 *   rename here before it merges.
 *
 * family-pages.json:
 *   { "self": "unsaid", "page": "{slug}.html", "links": { "unsent": [""], "plumb": [""] } }
 * "page" says how one of this app's pages is a file in its build ("" is its home, index.html); "links"
 * lists, per app, the pages linked or handed to ("" for the app's home; a hash route counts as "").
 *
 * No dependencies; Node 22's fetch. In GitHub Actions, problems are also printed as annotations.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const FAMILY_ORIGIN = 'https://bowo-prasetyo.github.io';
/** Where each app's list lives, so the others can read it. */
const APPS = {
  unsent: { repo: 'bowo-prasetyo/unsent', list: 'src/family/family-pages.json' },
  unsaid: { repo: 'bowo-prasetyo/unsaid', list: 'src/family/family-pages.json' },
  intact: { repo: 'bowo-prasetyo/intact', list: 'src/family-pages.json' },
  plumb: { repo: 'bowo-prasetyo/plumb', list: 'src/family-pages.json' },
};

const args = process.argv.slice(2);
const listPath = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const dist = option('dist', 'dist');
const modes = { outbound: option('outbound', 'error'), inbound: option('inbound', 'error') };

function usage(message) {
  console.error(`check-family-links: ${message}\nUsage: node check-family-links.mjs <family-pages.json> [--dist dist] [--outbound error|warn|skip] [--inbound error|warn|skip]`);
  process.exit(2);
}
for (const [name, mode] of Object.entries(modes)) if (!['error', 'warn', 'skip'].includes(mode)) usage(`--${name} must be error, warn or skip`);
if (!listPath) usage('the path of this app’s family-pages.json is missing');

const ACTIONS = process.env.GITHUB_ACTIONS === 'true';
let failed = false;
function report(mode, message) {
  if (mode === 'error') failed = true;
  const level = mode === 'error' ? 'error' : 'warning';
  console.log(ACTIONS ? `::${level}::${message.replaceAll('\n', '%0A')}` : `${level}: ${message}`);
}

/** The list's shape; each app's unit tests check the same. */
function validate(list, where) {
  const problems = [];
  if (!APPS[list.self]) problems.push(`"self" must be one of ${Object.keys(APPS).join(', ')}`);
  if (typeof list.page !== 'string' || !list.page.includes('{slug}')) problems.push('"page" must contain {slug}');
  if (typeof list.links !== 'object' || list.links === null) problems.push('"links" is missing');
  else
    for (const [app, pages] of Object.entries(list.links)) {
      if (!APPS[app] || app === list.self) problems.push(`"links" names "${app}", not another app of the family`);
      if (!Array.isArray(pages) || pages.some((p) => typeof p !== 'string' || /^\/|\.\.|[?#]/.test(p))) problems.push(`"links.${app}" must be page paths ("" for the home)`);
    }
  if (problems.length) {
    console.error(`check-family-links: ${where} is not a valid list: ${problems.join('; ')}.`);
    process.exit(2);
  }
  return list;
}

const url = (app, page) => `${FAMILY_ORIGIN}/${app}/${page}`;
const fileFor = (list, page) => (page === '' ? 'index.html' : list.page.replaceAll('{slug}', page));

const own = validate(JSON.parse(readFileSync(listPath, 'utf8')), listPath);

// --- Outbound: our links against the live sites -------------------------------
if (modes.outbound !== 'skip') {
  let total = 0;
  let found = 0;
  for (const [app, pages] of Object.entries(own.links)) {
    for (const page of pages) {
      total++;
      try {
        const response = await fetch(url(app, page), { headers: { 'user-agent': 'family-links-check' } });
        if (response.ok) found++;
        else report(modes.outbound, `This app links to ${url(app, page)}, which answers HTTP ${response.status}. Fix the link (and ${listPath}), or, if ${app} hasn't deployed that page yet, deploy it first.`);
      } catch (error) {
        report(modes.outbound, `Could not reach ${url(app, page)}: ${error.message}`);
      }
    }
  }
  console.log(`Outbound: ${found} of ${total} family pages this app links to answer on the live sites.`);
}

// --- Inbound: the other apps' links against this build ----------------------------
if (modes.inbound !== 'skip') {
  const ref = process.env.SISTER_REF || 'main';
  for (const [app, { repo, list }] of Object.entries(APPS)) {
    if (app === own.self) continue;
    const listUrl = `https://raw.githubusercontent.com/${repo}/${ref}/${list}`;
    try {
      const response = await fetch(listUrl, { headers: { 'user-agent': 'family-links-check' } });
      if (response.status === 404) {
        report('warn', `${app} has no list at ${listUrl} yet, so its links here were not checked.`);
        continue;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const theirs = validate(JSON.parse(await response.text()), listUrl);
      const pages = theirs.links[own.self] ?? [];
      if (pages.length && !existsSync(dist)) usage(`${dist}/ does not exist: build first, or pass --inbound skip`);
      const missing = pages.filter((page) => !existsSync(join(dist, fileFor(own, page))));
      for (const page of missing) {
        report(modes.inbound, `${app} links to ${url(own.self, page)}, but this build has no ${fileFor(own, page)}. Keep that page until ${app} links somewhere else (${repo}, ${list}).`);
      }
      console.log(`Inbound: ${pages.length - missing.length} of ${pages.length} pages ${app} links to here are in this build.`);
    } catch (error) {
      report(modes.inbound, `Could not read ${app}'s list (${listUrl}): ${error.message}`);
    }
  }
}

process.exit(failed ? 1 : 0);
