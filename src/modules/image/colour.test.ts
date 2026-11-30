import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { converterToSrgb, iccProfile, isSrgb, nclxProfile, primariesToXyzD50, profileFromColr, SRGB, type Profile } from './colour';
import { planHeic } from './heif';

/**
 * Reference values come from LittleCMS (through PIL.ImageCms), converting the
 * same Display P3 profile to sRGB: scripts/make-heic-fixtures.py.
 */
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const P3_ICC = fixture('display-p3.icc');
const SAMPLES = (JSON.parse(readFileSync(new URL('./fixtures/display-p3.samples.json', import.meta.url), 'utf8')) as { samples: { p3: number[]; srgb: number[] }[] }).samples;

const convertOne = (p: Profile, rgb: number[]) => {
  const px = new Uint8ClampedArray([...rgb, 255]);
  converterToSrgb(p)!(px);
  return [...px.slice(0, 3)];
};

describe('ICC profiles', () => {
  it('reads a Display P3 matrix/TRC profile', () => {
    const p = iccProfile(P3_ICC)!;
    expect(p.description).toBe('Display P3 (Unsent test)');
    const fromChromaticities = primariesToXyzD50([0.68, 0.32], [0.265, 0.69], [0.15, 0.06]);
    p.toXyzD50.forEach((v, i) => expect(v).toBeCloseTo(fromChromaticities[i]!, 3));
    expect(isSrgb(p)).toBe(false);
  });

  it('converts Display P3 to sRGB as LittleCMS does', () => {
    const p = iccProfile(P3_ICC)!;
    let worst = 0;
    for (const s of SAMPLES) {
      const ours = convertOne(p, s.p3);
      worst = Math.max(worst, ...ours.map((v, i) => Math.abs(v - s.srgb[i]!)));
    }
    expect(worst).toBeLessThanOrEqual(1);
  });

  it('reads curves of every kind: gamma, table, and parametric', () => {
    // A minimal profile with sRGB primaries and the given curve, built in place.
    const withCurve = (curve: number[]) => {
      const base = new Uint8Array(P3_ICC);
      const p = iccProfile(base)!;
      const v = new DataView(base.buffer);
      const count = v.getUint32(128);
      let trc = 0;
      for (let i = 0; i < count; i++) if (String.fromCharCode(...base.subarray(132 + i * 12, 136 + i * 12)) === 'rTRC') trc = v.getUint32(136 + i * 12);
      expect(p).toBeTruthy();
      const out = new Uint8Array(base.length + curve.length);
      out.set(base);
      out.set(curve, base.length);
      const ov = new DataView(out.buffer);
      for (let i = 0; i < count; i++) {
        const sig = String.fromCharCode(...out.subarray(132 + i * 12, 136 + i * 12));
        if (sig.endsWith('TRC')) ov.setUint32(136 + i * 12, base.length);
      }
      expect(trc).toBeGreaterThan(0);
      return iccProfile(out)!.curves[0]!;
    };
    const u32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
    const enc = (s: string) => [...s].map((c) => c.charCodeAt(0));
    const gamma22 = withCurve([...enc('curv'), 0, 0, 0, 0, ...u32(1), 0x02, 0x33]);
    expect(gamma22(0.5)).toBeCloseTo(0.5 ** (0x233 / 256), 4);
    const table = withCurve([...enc('curv'), 0, 0, 0, 0, ...u32(3), 0, 0, 0x40, 0, 0xff, 0xff]);
    expect(table(0.5)).toBeCloseTo(0x4000 / 65535, 4);
    expect(table(0.75)).toBeCloseTo((0x4000 / 65535 + 1) / 2, 3);
    const s15 = (x: number) => u32(Math.round(x * 65536));
    const para0 = withCurve([...enc('para'), 0, 0, 0, 0, 0, 0, 0, 0, ...s15(1.8)]);
    expect(para0(0.5)).toBeCloseTo(0.5 ** 1.8, 3);
  });

  it('refuses profiles it cannot apply', () => {
    // CMYK, from PDF.js's colour profiles.
    expect(iccProfile(new Uint8Array(readFileSync(new URL('../../../node_modules/pdfjs-dist/iccs/CGATS001Compat-v2-micro.icc', import.meta.url))))).toBeNull();
    expect(iccProfile(new Uint8Array(200))).toBeNull();
  });
});

describe('nclx colour', () => {
  it('converts Display P3 (primaries 12) the same as the ICC profile', () => {
    const p = nclxProfile(12, 13)!;
    expect(p.description).toBe('Display P3');
    let worst = 0;
    for (const s of SAMPLES) worst = Math.max(worst, ...convertOne(p, s.p3).map((v, i) => Math.abs(v - s.srgb[i]!)));
    expect(worst).toBeLessThanOrEqual(1);
  });

  it('needs no conversion for sRGB, BT.709 or unspecified primaries', () => {
    for (const [primaries, transfer] of [
      [1, 13],
      [1, 1],
      [2, 2],
    ] as const) {
      const p = nclxProfile(primaries, transfer)!;
      expect(isSrgb(p), `${primaries}/${transfer}`).toBe(true);
      expect(converterToSrgb(p)).toBeNull();
    }
    expect(converterToSrgb(SRGB)).toBeNull();
  });

  it('leaves HDR and unknown colour spaces alone', () => {
    expect(nclxProfile(9, 16)).toBeNull(); // BT.2020 PQ
    expect(nclxProfile(9, 18)).toBeNull(); // BT.2020 HLG
    expect(nclxProfile(22, 13)).toBeNull();
    expect(nclxProfile(9, 14)?.description).toBe('BT.2020');
  });
});

describe('HEIC colour', () => {
  it('finds the profile a HEIC photo declares, ICC or nclx', () => {
    const icc = planHeic(fixture('display-p3.heic')).colour;
    expect(Buffer.from(icc.icc!).equals(Buffer.from(P3_ICC))).toBe(true);
    expect(profileFromColr(icc)?.description).toBe('Display P3 (Unsent test)');
    const nclx = planHeic(fixture('p3-nclx.heic')).colour;
    expect(nclx.icc).toBeUndefined();
    expect(nclx.nclx).toMatchObject({ primaries: 12, transfer: 13 });
    expect(profileFromColr(nclx)?.description).toBe('Display P3');
    // The other test photos are sRGB: nothing to convert.
    for (const name of ['photo.heic', 'grid.heic']) {
      const p = profileFromColr(planHeic(fixture(name)).colour);
      expect(!p || isSrgb(p), name).toBe(true);
    }
  });
});
