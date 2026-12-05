/**
 * Writes src/locales/tools/en.json: the English of every message written where it is used, for
 * translators (src/i18n/opMessages.ts): the operations' names, help and settings, the modules, the
 * landing pages, the words in data files (the starting workflows, links to Unsaid's pages, the
 * licences list), and every tm() and tmn() in the code. Translations go in
 * src/locales/tools/<lang>.json.
 *
 *   node scripts/make-messages.mjs          write it
 *   node scripts/make-messages.mjs --check  fail if it is out of date
 *
 * src/i18n/i18n.test.ts fails while the file is out of date.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runnerImport } from 'vite';

const PATH = new URL('../src/locales/tools/en.json', import.meta.url);
const opts = { configFile: false, logLevel: 'error' };
const { module: modules } = await runnerImport('./src/modules/index.ts', opts);
const { module: landings } = await runnerImport('./src/landing/landings.ts', opts);
const { module: recipes } = await runnerImport('./src/ui/recipes.ts', opts);
const { module: targets } = await runnerImport('./src/family/targets.ts', opts);
const { module: messages } = await runnerImport('./src/i18n/opMessages.ts', opts);
const { module: opText } = await runnerImport('./src/i18n/opText.ts', opts);

const files = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
const sources = Object.fromEntries(files('src').map((f) => [f, readFileSync(f, 'utf8')]));
const json5 = (path) => JSON.parse(readFileSync(path, 'utf8'));
// Words kept in data files: the starting workflows (src/ui/recipes.ts), the links to Unsaid's pages
// (src/family/targets.ts, src/landing/sister-links.json) and what each component on the licences page is used for.
const data = [
  ...recipes.PRESET_RECIPES.map((r) => [`recipes.${r.id.replace(/^preset\./, '')}.name`, r.name, 'recipes.ts']),
  ...Object.entries(targets.UNSAID_FOR_KIND).flatMap(([kind, t]) => [
    [`unsaidLinks.${kind}.title`, t.title, 'targets.ts'],
    [`unsaidLinks.${kind}.does`, t.does, 'targets.ts'],
  ]),
  ...Object.entries(json5('src/landing/sister-links.json').links).flatMap(([slug, l]) => [
    [`sisterLinks.${slug}.title`, l.title, 'sister-links.json'],
    ...(l.does ? [[`sisterLinks.${slug}.does`, l.does, 'sister-links.json']] : []),
  ]),
  ...json5('src/legal/thirdParty.json').map((c) => [`licenceList.${opText.optionKey(c.name)}.usedFor`, c.usedFor, 'thirdParty.json']),
];
const catalog = messages.opMessages(modules.createRegistry().list(), modules.MODULES, landings.LANDINGS, sources, data);
const json = `${JSON.stringify(catalog, null, 2)}\n`;

if (process.argv.includes('--check')) {
  if (!existsSync(PATH) || readFileSync(PATH, 'utf8') !== json) {
    console.error('src/locales/tools/en.json is out of date. Run: node scripts/make-messages.mjs');
    process.exit(1);
  }
  console.log('The operations’ messages are up to date.');
} else {
  writeFileSync(PATH, json);
  const count = (node) => Object.values(node).reduce((n, v) => n + (typeof v === 'string' ? 1 : count(v)), 0);
  console.log(`Wrote src/locales/tools/en.json (${count(catalog)} messages).`);
}
