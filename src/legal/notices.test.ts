import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { listedPackages, NOTICES_PATH, notices, summary, summaryJson, SUMMARY_PATH } from '../../scripts/make-third-party-notices.mjs';

const root = new URL('../../', import.meta.url);
const committed = (p: string) => readFileSync(new URL(p, root), 'utf8');
const pkg = JSON.parse(committed('package.json')) as { dependencies: Record<string, string> };

describe('third-party notices', () => {
  it('are up to date with the installed packages (run node scripts/make-third-party-notices.mjs)', () => {
    expect(committed(NOTICES_PATH) === notices(), `${NOTICES_PATH} is out of date`).toBe(true);
    expect(committed(SUMMARY_PATH)).toBe(summaryJson());
  });

  it('list every runtime dependency', () => {
    const listed = new Set(listedPackages());
    for (const dep of Object.keys(pkg.dependencies)) expect(listed.has(dep), dep).toBe(true);
  });

  it('name the exact HEIC decoder versions and link their source', () => {
    const by = Object.fromEntries(summary().map((c) => [c.name, c]));
    expect(by['libheif']).toMatchObject({ version: '1.23.5', license: 'LGPL-3.0', source: 'https://github.com/strukturag/libheif/tree/v1.23.5' });
    expect(by['libde265']).toMatchObject({ version: '1.0.15', license: 'LGPL-3.0', source: 'https://github.com/strukturag/libde265/tree/v1.0.15' });
    expect(by['libheif-js']?.version).toBe(JSON.parse(committed('node_modules/libheif-js/package.json')).version);
    const text = notices();
    expect(text).toContain('GNU LESSER GENERAL PUBLIC LICENSE');
    expect(text).toContain('GNU GENERAL PUBLIC LICENSE');
    expect(text).toContain('based in part on the work of the Independent JPEG Group');
  });
});
