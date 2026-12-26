/**
 * Writes THIRD_PARTY_NOTICES.md (repository root: every bundled component
 * with its full licence text) and src/legal/thirdParty.json (the summary the
 * Licences page shows), from the catalogue below and the installed packages.
 *
 *   node scripts/make-third-party-notices.mjs          write both files
 *   node scripts/make-third-party-notices.mjs --check  fail if they are out of date
 *
 * Versions of npm packages are read from node_modules, so updating a
 * dependency only needs this script to be run again. Components compiled
 * into another package (libheif inside libheif-js, MozJPEG inside
 * @jsquash/jpeg…) carry their version here, pinned to the package that
 * contains them: when that package changes, generation fails until the
 * entry is checked. src/legal/notices.test.ts checks the files are current;
 * e2e/legal.spec.ts checks that every npm package in the build is listed.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, ROOT), 'utf8');
const installed = (pkg) => JSON.parse(read(`node_modules/${pkg}/package.json`)).version;

export const REPOSITORY = 'https://github.com/bowo-prasetyo/unsent';

/**
 * Everything the built site contains that Unsent did not write.
 * - npm: the package (version read from node_modules), or
 * - version + pinnedTo: a component compiled into package `pinnedTo.npm`, checked at that package's version.
 * - texts: licence files, relative to the repository root.
 * - partOf: the component that bundles it.
 * - onlyWith: a build setting the component depends on (HEIC_DECODER=libheif).
 */
const CATALOGUE = [
  // --- Interface ---
  { name: 'React', npm: 'react', license: 'MIT', source: 'https://github.com/facebook/react', usedFor: 'User interface', texts: ['node_modules/react/LICENSE'] },
  { name: 'React DOM', npm: 'react-dom', license: 'MIT', source: 'https://github.com/facebook/react', usedFor: 'User interface', texts: ['node_modules/react-dom/LICENSE'] },
  { name: 'Scheduler', npm: 'scheduler', license: 'MIT', source: 'https://github.com/facebook/react', usedFor: 'User interface', partOf: 'React DOM', texts: ['node_modules/scheduler/LICENSE'] },

  // --- PDF ---
  { name: 'pdf-lib', npm: 'pdf-lib', license: 'MIT', source: 'https://github.com/Hopding/pdf-lib', usedFor: 'Editing and creating PDFs', texts: ['node_modules/pdf-lib/LICENSE.md'] },
  { name: '@pdf-lib/standard-fonts', npm: '@pdf-lib/standard-fonts', license: 'MIT', source: 'https://github.com/Hopding/standard-fonts', usedFor: 'Editing and creating PDFs', partOf: 'pdf-lib', texts: ['node_modules/@pdf-lib/standard-fonts/LICENSE.md'] },
  { name: '@pdf-lib/upng', npm: '@pdf-lib/upng', license: 'MIT', source: 'https://github.com/Hopding/upng', usedFor: 'Editing and creating PDFs', partOf: 'pdf-lib', texts: ['node_modules/@pdf-lib/upng/LICENSE'] },
  { name: 'pako', npm: 'pako', license: 'MIT AND Zlib', source: 'https://github.com/nodeca/pako', usedFor: 'Editing and creating PDFs', partOf: 'pdf-lib', texts: ['node_modules/pako/LICENSE'] },
  { name: 'tslib', npm: 'tslib', license: '0BSD', source: 'https://github.com/Microsoft/tslib', usedFor: 'Editing and creating PDFs', partOf: 'pdf-lib', texts: ['node_modules/tslib/LICENSE.txt'] },
  { name: 'PDF.js', npm: 'pdfjs-dist', license: 'Apache-2.0', source: 'https://github.com/mozilla/pdf.js', usedFor: 'PDF page previews and text extraction', texts: ['node_modules/pdfjs-dist/LICENSE'] },
  {
    name: 'OpenJPEG (in PDF.js)',
    version: 'bundled with PDF.js 6.5.438',
    pinnedTo: { npm: 'pdfjs-dist', version: '6.5.438' },
    license: 'BSD-2-Clause',
    source: 'https://github.com/uclouvain/openjpeg',
    usedFor: 'PDF page previews (JPEG 2000 images)',
    partOf: 'PDF.js',
    texts: ['node_modules/pdfjs-dist/wasm/LICENSE_OPENJPEG', 'node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_OPENJPEG'],
  },
  {
    name: 'PDFium JBIG2 decoder (in PDF.js)',
    version: 'bundled with PDF.js 6.5.438',
    pinnedTo: { npm: 'pdfjs-dist', version: '6.5.438' },
    license: 'BSD-3-Clause AND Apache-2.0',
    source: 'https://pdfium.googlesource.com/pdfium/',
    usedFor: 'PDF page previews (JBIG2 images)',
    partOf: 'PDF.js',
    texts: ['node_modules/pdfjs-dist/wasm/LICENSE_JBIG2', 'node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_JBIG2'],
  },
  {
    name: 'qcms (in PDF.js)',
    version: 'bundled with PDF.js 6.5.438',
    pinnedTo: { npm: 'pdfjs-dist', version: '6.5.438' },
    license: 'MIT',
    source: 'https://github.com/FirefoxGraphics/qcms',
    usedFor: 'PDF page previews (colour management)',
    partOf: 'PDF.js',
    texts: ['node_modules/pdfjs-dist/wasm/LICENSE_QCMS', 'node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_QCMS'],
  },
  {
    name: 'Foxit standard fonts (in PDF.js)',
    version: 'bundled with PDF.js 6.5.438',
    pinnedTo: { npm: 'pdfjs-dist', version: '6.5.438' },
    license: 'BSD-3-Clause',
    source: 'https://pdfium.googlesource.com/pdfium/',
    usedFor: 'PDF page previews and text extraction (fonts a PDF names but does not embed)',
    partOf: 'PDF.js',
    texts: ['node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT'],
  },
  {
    name: 'Liberation fonts (in PDF.js)',
    version: 'bundled with PDF.js 6.5.438',
    pinnedTo: { npm: 'pdfjs-dist', version: '6.5.438' },
    license: 'GPL-2.0 with font exception',
    source: 'https://github.com/liberationfonts/liberation-fonts',
    usedFor: 'PDF page previews and text extraction (fonts a PDF names but does not embed)',
    partOf: 'PDF.js',
    note: 'The font files are served as they are; they are their own source.',
    texts: ['node_modules/pdfjs-dist/standard_fonts/LICENSE_LIBERATION'],
  },
  {
    name: 'Adobe CMaps (in PDF.js)',
    version: 'bundled with PDF.js 6.5.438',
    pinnedTo: { npm: 'pdfjs-dist', version: '6.5.438' },
    license: 'BSD-3-Clause',
    source: 'https://github.com/adobe-type-tools/cmap-resources',
    usedFor: 'PDF page previews and text extraction (Chinese, Japanese and Korean text)',
    partOf: 'PDF.js',
    texts: ['node_modules/pdfjs-dist/cmaps/LICENSE'],
  },
  {
    name: 'CGATS001Compat ICC profile (in PDF.js)',
    version: 'bundled with PDF.js 6.5.438',
    pinnedTo: { npm: 'pdfjs-dist', version: '6.5.438' },
    license: 'CC0-1.0',
    source: 'https://github.com/mozilla/pdf.js',
    usedFor: 'PDF page previews (CMYK colours)',
    partOf: 'PDF.js',
    texts: ['node_modules/pdfjs-dist/iccs/LICENSE'],
  },

  // --- Markdown to PDF ---
  {
    name: 'MathJax',
    npm: 'mathjax-full',
    license: 'Apache-2.0',
    source: 'https://github.com/mathjax/MathJax-src/tree/3.2.2',
    usedFor: 'Equations in PDFs made from Markdown',
    note: 'Includes the outlines of the MathJax TeX fonts, which are drawn into the PDF.',
    texts: ['node_modules/mathjax-full/LICENSE'],
  },
  { name: 'mhchemParser', npm: 'mhchemparser', license: 'Apache-2.0', source: 'https://github.com/mhchem/mhchemParser', usedFor: 'Chemical equations (\\ce) in PDFs made from Markdown', partOf: 'MathJax', texts: ['node_modules/mhchemparser/LICENSE.txt'] },
  { name: 'marked', npm: 'marked', license: 'MIT', source: 'https://github.com/markedjs/marked', usedFor: 'Reading Markdown', texts: ['node_modules/marked/LICENSE'] },
  {
    name: 'fontkit',
    npm: '@pdf-lib/fontkit',
    license: 'MIT AND BSD-3-Clause AND ISC AND Apache-2.0',
    source: 'https://github.com/Hopding/fontkit',
    usedFor: 'Fonts in PDFs made from Markdown',
    note: '@pdf-lib/fontkit does not ship a licence file; the text is fontkit’s MIT licence, with the packages its build bundles.',
    texts: ['scripts/licenses/fontkit.txt'],
  },
  {
    name: 'Noto Sans',
    npm: '@expo-google-fonts/noto-sans',
    license: 'OFL-1.1',
    source: 'https://github.com/notofonts/latin-greek-cyrillic',
    usedFor: 'Text in PDFs made from Markdown',
    note: 'The font files are served as they are; they are their own source. The package that carries them (Expo, MIT) is not part of the site.',
    texts: ['node_modules/@expo-google-fonts/noto-sans/LICENSE_FONT'],
  },
  {
    name: 'Noto Sans Mono',
    npm: '@expo-google-fonts/noto-sans-mono',
    license: 'OFL-1.1',
    source: 'https://github.com/notofonts/latin-greek-cyrillic',
    usedFor: 'Code in PDFs made from Markdown',
    note: 'The font file is served as it is; it is its own source.',
    texts: ['node_modules/@expo-google-fonts/noto-sans-mono/LICENSE_FONT'],
  },
  {
    name: 'Noto Sans JP',
    npm: '@expo-google-fonts/noto-sans-jp',
    license: 'OFL-1.1',
    source: 'https://github.com/notofonts/noto-cjk',
    usedFor: 'Japanese and Chinese text in PDFs made from Markdown',
    note: 'The font files are served as they are; they are their own source.',
    texts: ['node_modules/@expo-google-fonts/noto-sans-jp/LICENSE_FONT'],
  },

  // --- Images ---
  { name: 'jSquash AVIF', npm: '@jsquash/avif', license: 'Apache-2.0', source: 'https://github.com/jamsinclair/jSquash', usedFor: 'AVIF encoding', texts: ['node_modules/@jsquash/avif/LICENSE'] },
  {
    name: 'libavif',
    version: '1.0.1',
    pinnedTo: { npm: '@jsquash/avif', version: '2.1.1' },
    license: 'BSD-2-Clause',
    source: 'https://github.com/AOMediaCodec/libavif/tree/v1.0.1',
    usedFor: 'AVIF encoding',
    partOf: 'jSquash AVIF',
    note: 'jSquash does not ship this licence file; the text is libavif’s LICENSE.',
    texts: ['scripts/licenses/libavif.txt'],
  },
  {
    name: 'libaom (AV1 encoder)',
    version: '3.7.0',
    pinnedTo: { npm: '@jsquash/avif', version: '2.1.1' },
    license: 'BSD-2-Clause',
    source: 'https://aomedia.googlesource.com/aom/+/refs/tags/v3.7.0',
    usedFor: 'AVIF encoding',
    partOf: 'jSquash AVIF',
    note: 'jSquash does not ship this licence file; the text is libaom’s LICENSE. AV1 is also covered by the Alliance for Open Media Patent License 1.0 (https://aomedia.org/license/patent-license/), a royalty-free patent licence.',
    texts: ['scripts/licenses/libaom.txt'],
  },
  { name: 'jSquash JPEG', npm: '@jsquash/jpeg', license: 'Apache-2.0', source: 'https://github.com/jamsinclair/jSquash', usedFor: 'JPEG encoding', texts: ['node_modules/@jsquash/jpeg/LICENSE'] },
  {
    name: 'MozJPEG (libjpeg-turbo)',
    version: 'bundled with jSquash JPEG 1.6.0',
    pinnedTo: { npm: '@jsquash/jpeg', version: '1.6.0' },
    license: 'IJG AND BSD-3-Clause AND Zlib',
    source: 'https://github.com/mozilla/mozjpeg',
    usedFor: 'JPEG encoding',
    partOf: 'jSquash JPEG',
    note: 'This software is based in part on the work of the Independent JPEG Group.',
    texts: ['node_modules/@jsquash/jpeg/codec/LICENSE.codec.md'],
  },
  { name: 'jSquash WebP', npm: '@jsquash/webp', license: 'Apache-2.0', source: 'https://github.com/jamsinclair/jSquash', usedFor: 'WebP encoding', texts: ['node_modules/@jsquash/webp/LICENSE'] },
  {
    name: 'libwebp',
    version: 'bundled with jSquash WebP 1.5.0',
    pinnedTo: { npm: '@jsquash/webp', version: '1.5.0' },
    license: 'BSD-3-Clause',
    source: 'https://chromium.googlesource.com/webm/libwebp',
    usedFor: 'WebP encoding',
    partOf: 'jSquash WebP',
    note: 'Google’s additional patent grant for libwebp: https://chromium.googlesource.com/webm/libwebp/+/refs/heads/main/PATENTS',
    texts: ['node_modules/@jsquash/webp/codec/LICENSE.codec.md'],
  },
  { name: 'jSquash OxiPNG', npm: '@jsquash/oxipng', license: 'Apache-2.0', source: 'https://github.com/jamsinclair/jSquash', usedFor: 'PNG compression', texts: ['node_modules/@jsquash/oxipng/LICENSE'] },
  {
    name: 'OxiPNG',
    version: '3.0.0',
    pinnedTo: { npm: '@jsquash/oxipng', version: '2.3.0' },
    license: 'MIT',
    source: 'https://github.com/shssoichiro/oxipng/tree/v3.0.0',
    usedFor: 'PNG compression',
    partOf: 'jSquash OxiPNG',
    note: 'Compiled from Rust together with its crate dependencies, which are MIT and/or Apache-2.0 licensed (see OxiPNG’s Cargo.toml at this version).',
    texts: ['node_modules/@jsquash/oxipng/codec/LICENSE.codec.md'],
  },
  { name: 'wasm-feature-detect', npm: 'wasm-feature-detect', license: 'Apache-2.0', source: 'https://github.com/GoogleChromeLabs/wasm-feature-detect', usedFor: 'Choosing image encoders', partOf: 'jSquash', texts: ['node_modules/wasm-feature-detect/LICENSE'] },
  {
    name: 'libheif-js',
    npm: 'libheif-js',
    license: 'LGPL-3.0',
    source: 'https://github.com/catdad-experiments/libheif-js/tree/v1.23.5',
    usedFor: 'Reading HEIC photos (see “HEIC decoder” below)',
    onlyWith: 'HEIC_DECODER=libheif',
    texts: ['node_modules/libheif-js/LICENSE'],
  },
  {
    name: 'libheif',
    version: '1.23.5',
    pinnedTo: { npm: 'libheif-js', version: '1.23.5' },
    license: 'LGPL-3.0',
    source: 'https://github.com/strukturag/libheif/tree/v1.23.5',
    usedFor: 'Reading HEIC photos',
    partOf: 'libheif-js',
    onlyWith: 'HEIC_DECODER=libheif',
    note: 'Version as reported by the compiled library itself (heif_get_version).',
    texts: ['node_modules/libheif-js/libheif-wasm/LICENSE'],
  },
  {
    name: 'libde265',
    version: '1.0.15',
    pinnedTo: { npm: 'libheif-js', version: '1.23.5' },
    license: 'LGPL-3.0',
    source: 'https://github.com/strukturag/libde265/tree/v1.0.15',
    usedFor: 'Reading HEIC photos (HEVC decoding)',
    partOf: 'libheif-js',
    onlyWith: 'HEIC_DECODER=libheif',
    note: 'Copyright struktur AG, Dirk Farin and contributors. Version as found in the compiled library. libheif-js ships no separate licence file for it; libde265 is licensed under the same LGPL-3.0 (with GPL-3.0), whose text is given for libheif above. HEVC decoding may be covered by patents in some countries; see the README.',
    texts: [],
  },

  // --- Data and files ---
  { name: 'Mediabunny', npm: 'mediabunny', license: 'MPL-2.0', source: 'https://github.com/Vanilagy/mediabunny', usedFor: 'Merging and trimming videos and audio, extracting sound', texts: ['node_modules/mediabunny/LICENSE'] },
  { name: 'fflate', npm: 'fflate', license: 'MIT', source: 'https://github.com/101arrowz/fflate', usedFor: 'ZIP archives', texts: ['node_modules/fflate/LICENSE'] },
  { name: 'hash-wasm', npm: 'hash-wasm', license: 'MIT', source: 'https://github.com/Daninet/hash-wasm', usedFor: 'Checksums', texts: ['node_modules/hash-wasm/LICENSE'] },
  { name: 'Papa Parse', npm: 'papaparse', license: 'MIT', source: 'https://github.com/mholt/PapaParse', usedFor: 'CSV', texts: ['node_modules/papaparse/LICENSE'] },
  { name: 'YAML', npm: 'yaml', license: 'ISC', source: 'https://github.com/eemeli/yaml', usedFor: 'YAML', texts: ['node_modules/yaml/LICENSE'] },
  { name: 'fast-xml-parser', npm: 'fast-xml-parser', license: 'MIT', source: 'https://github.com/NaturalIntelligence/fast-xml-parser', usedFor: 'XML and Excel', texts: ['node_modules/fast-xml-parser/LICENSE'] },
  { name: 'fast-xml-builder', npm: 'fast-xml-builder', license: 'MIT', source: 'https://github.com/NaturalIntelligence/fast-xml-builder', usedFor: 'XML', partOf: 'fast-xml-parser', texts: ['node_modules/fast-xml-builder/LICENSE'] },
  { name: 'strnum', npm: 'strnum', license: 'MIT', source: 'https://github.com/NaturalIntelligence/strnum', usedFor: 'XML and Excel', partOf: 'fast-xml-parser', texts: ['node_modules/strnum/LICENSE'] },
  { name: 'anynum', npm: 'anynum', license: 'MIT', source: 'https://github.com/NaturalIntelligence/anynum', usedFor: 'XML and Excel', partOf: 'fast-xml-parser', texts: ['node_modules/anynum/LICENSE'] },
  { name: 'is-unsafe', npm: 'is-unsafe', license: 'MIT', source: 'https://github.com/NaturalIntelligence/is-unsafe', usedFor: 'XML and Excel', partOf: 'fast-xml-parser', texts: ['node_modules/is-unsafe/LICENSE'] },
  { name: 'path-expression-matcher', npm: 'path-expression-matcher', license: 'MIT', source: 'https://github.com/NaturalIntelligence/path-expression-matcher', usedFor: 'XML and Excel', partOf: 'fast-xml-parser', texts: ['node_modules/path-expression-matcher/LICENSE'] },
  { name: 'xml-naming', npm: 'xml-naming', license: 'MIT', source: 'https://github.com/NaturalIntelligence/xml-naming', usedFor: 'XML and Excel', partOf: 'fast-xml-parser', texts: ['node_modules/xml-naming/LICENSE'] },
  { name: '@nodable/entities', npm: '@nodable/entities', license: 'MIT', source: 'https://github.com/nodable/val-parsers', usedFor: 'XML and Excel', partOf: 'fast-xml-parser', texts: ['scripts/licenses/nodable-entities.txt'] },
];

/** npm package names the catalogue covers (for the build check in e2e/legal.spec.ts). */
export const listedPackages = () => CATALOGUE.filter((c) => c.npm).map((c) => c.npm);

function resolved() {
  return CATALOGUE.map((c) => {
    if (c.pinnedTo) {
      const now = installed(c.pinnedTo.npm);
      if (now !== c.pinnedTo.version) {
        throw new Error(`${c.pinnedTo.npm} is now ${now} (catalogue checked ${c.pinnedTo.version}). Check the version and licence of ${c.name} inside it, then update its entry in scripts/make-third-party-notices.mjs.`);
      }
    }
    for (const t of c.texts) if (!existsSync(new URL(t, ROOT))) throw new Error(`${c.name}: licence file ${t} is missing`);
    return { ...c, version: c.npm ? installed(c.npm) : c.version };
  });
}

/** The summary for the Licences page. */
export function summary() {
  return resolved().map(({ name, version, license, source, usedFor, partOf, onlyWith }) => ({
    name,
    version,
    license,
    source,
    usedFor,
    ...(partOf ? { partOf } : {}),
    ...(onlyWith ? { onlyWith } : {}),
  }));
}

const fence = (text) => `~~~~text\n${text.replace(/\s+$/, '')}\n~~~~`;

/** THIRD_PARTY_NOTICES.md */
export function notices() {
  const items = resolved();
  const out = [];
  out.push('# Third-party notices', '');
  out.push(`Unsent is free software under the Mozilla Public License 2.0 (see [LICENSE](LICENSE)). Source code: ${REPOSITORY}`, '');
  out.push(
    'The site built from this repository includes the third-party software below, with its licence texts. This file is generated by `scripts/make-third-party-notices.mjs` from the installed packages; do not edit it by hand. The same list is shown on the site’s Licences page, and this file is served with the site as `third-party-notices.txt`.',
    '',
  );
  out.push('| Component | Version | Licence | Part of | Source |', '|---|---|---|---|---|');
  for (const c of items) out.push(`| ${c.name}${c.onlyWith ? ` (only in ${c.onlyWith} builds)` : ''} | ${c.version} | ${c.license} | ${c.partOf ?? ''} | ${c.source} |`);
  out.push('');
  out.push('## HEIC decoder (LGPL-3.0, optional)', '');
  out.push(
    'The default build includes no HEIC decoder: HEIC photos are decoded by the browser itself (Safari, or the platform’s HEVC decoder through WebCodecs in Chrome and Edge). Builds made with `HEIC_DECODER=libheif` also include libheif and libde265, licensed under the GNU Lesser General Public License 3.0, through libheif-js: its pre-built file `libheif-wasm/libheif-bundle.mjs` is served **unmodified** at `assets/vendor/libheif-js-<version>/libheif-bundle.js`, separate from Unsent’s own code, and loaded only when a HEIC photo is opened in a browser that cannot decode it otherwise. To use a modified version, replace that file with your own build of libheif-js that has the same interface (a default export returning `{ HeifDecoder }`). The corresponding source code is at the links above for the exact versions used. HEVC decoding may be covered by patents; see the README.',
    '',
  );
  const seen = new Map();
  for (const c of items) {
    out.push('---', '', `## ${c.name} ${c.version}`, '', `Licence: ${c.license}. Source: ${c.source}${c.partOf ? `. Part of ${c.partOf}.` : ''}${c.onlyWith ? ` Only in ${c.onlyWith} builds.` : ''}`, '');
    if (c.note) out.push(c.note, '');
    for (const t of c.texts) {
      const text = read(t);
      const same = seen.get(text);
      if (same) out.push(`Licence text: the same as for ${same} above.`, '');
      else {
        seen.set(text, c.name);
        out.push(fence(text), '');
      }
    }
  }
  return `${out.join('\n').replace(/\n+$/, '')}\n`;
}

export const SUMMARY_PATH = 'src/legal/thirdParty.json';
export const NOTICES_PATH = 'THIRD_PARTY_NOTICES.md';
export const summaryJson = () => `${JSON.stringify(summary(), null, 2)}\n`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const files = { [NOTICES_PATH]: notices(), [SUMMARY_PATH]: summaryJson() };
  if (process.argv.includes('--check')) {
    const stale = Object.entries(files).filter(([p, s]) => !existsSync(new URL(p, ROOT)) || read(p) !== s);
    if (stale.length) {
      console.error(`Out of date: ${stale.map(([p]) => p).join(', ')}. Run: node scripts/make-third-party-notices.mjs`);
      process.exit(1);
    }
    console.log('Third-party notices are up to date.');
  } else {
    for (const [p, s] of Object.entries(files)) writeFileSync(new URL(p, ROOT), s);
    console.log(`Wrote ${Object.keys(files).join(' and ')}.`);
  }
}
