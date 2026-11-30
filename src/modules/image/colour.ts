/**
 * Colour profiles of decoded HEIC photos, and conversion to sRGB.
 *
 * iPhones take photos in Display P3, a wider colour space than sRGB, and say
 * so in the HEIF container ('colr': an ICC profile, or 'nclx' codes). When a
 * HEIC photo is decoded with the browser's video decoder (WebCodecs) or with
 * libheif, the pixels come out as stored, in that space; shown or saved as
 * sRGB they look slightly washed out. This converts them, as colour
 * management would: decode the transfer curve, convert the primaries (through
 * CIE XYZ, D50), clip to the sRGB gamut, encode with the sRGB curve.
 *
 * Supported: matrix/TRC ICC profiles (RGB, as cameras and phones write them;
 * curve types 'curv' and 'para'), and 'nclx' with BT.709, Display P3 or
 * BT.2020 primaries and an SDR transfer. Anything else (LUT-based profiles,
 * HDR transfers) is left as it is.
 */

/** Converts RGBA pixels in place. */
export type Converter = (rgba: Uint8ClampedArray) => void;

export type Matrix3 = [number, number, number, number, number, number, number, number, number];
/** A transfer curve: encoded value 0..1 to linear light 0..1. */
type Curve = (v: number) => number;

export interface Profile {
  /** RGB (linear) to XYZ, D50-adapted, row-major. */
  toXyzD50: Matrix3;
  curves: [Curve, Curve, Curve];
  /** What it is, for tests and messages. */
  description: string;
}

const mul = (a: Matrix3, b: Matrix3): Matrix3 => {
  const r = new Array(9).fill(0) as Matrix3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] = r[i * 3 + j]! + a[i * 3 + k]! * b[k * 3 + j]!;
  return r;
};

export function invert(m: Matrix3): Matrix3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [
    (e * i - f * h) / det,
    (c * h - b * i) / det,
    (b * f - c * e) / det,
    (f * g - d * i) / det,
    (a * i - c * g) / det,
    (c * d - a * f) / det,
    (d * h - e * g) / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ];
}

const xyz = (x: number, y: number): [number, number, number] => [x / y, 1, (1 - x - y) / y];
const D65 = xyz(0.3127, 0.329);
const D50: [number, number, number] = [0.9642, 1, 0.8249];
const BRADFORD: Matrix3 = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];

/** Bradford chromatic adaptation from white `src` to white `dst`. */
function adapt(src: [number, number, number], dst: [number, number, number]): Matrix3 {
  const s = [0, 1, 2].map((i) => BRADFORD[i * 3]! * src[0] + BRADFORD[i * 3 + 1]! * src[1] + BRADFORD[i * 3 + 2]! * src[2]);
  const d = [0, 1, 2].map((i) => BRADFORD[i * 3]! * dst[0] + BRADFORD[i * 3 + 1]! * dst[1] + BRADFORD[i * 3 + 2]! * dst[2]);
  return mul(invert(BRADFORD), mul([d[0]! / s[0]!, 0, 0, 0, d[1]! / s[1]!, 0, 0, 0, d[2]! / s[2]!], BRADFORD));
}

/** RGB to XYZ (D50) for primaries given as chromaticities, with a D65 white point. */
export function primariesToXyzD50(r: [number, number], g: [number, number], b: [number, number]): Matrix3 {
  const cols = [xyz(...r), xyz(...g), xyz(...b)];
  const m: Matrix3 = [cols[0]![0], cols[1]![0], cols[2]![0], cols[0]![1], cols[1]![1], cols[2]![1], cols[0]![2], cols[1]![2], cols[2]![2]];
  const inv = invert(m);
  const s = [0, 1, 2].map((i) => inv[i * 3]! * D65[0] + inv[i * 3 + 1]! * D65[1] + inv[i * 3 + 2]! * D65[2]);
  const scaled: Matrix3 = m.map((v, k) => v * s[k % 3]!) as Matrix3;
  return mul(adapt(D65, D50), scaled);
}

const srgbDecode: Curve = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const srgbEncode = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

const SRGB_PRIMARIES = primariesToXyzD50([0.64, 0.33], [0.3, 0.6], [0.15, 0.06]);
export const SRGB: Profile = { toXyzD50: SRGB_PRIMARIES, curves: [srgbDecode, srgbDecode, srgbDecode], description: 'sRGB' };

/** 'nclx' colour primaries (ITU-T H.273) this handles. */
const NCLX_PRIMARIES: Record<number, { name: string; xy: [[number, number], [number, number], [number, number]] }> = {
  1: { name: 'BT.709 / sRGB', xy: [[0.64, 0.33], [0.3, 0.6], [0.15, 0.06]] },
  9: { name: 'BT.2020', xy: [[0.708, 0.292], [0.17, 0.797], [0.131, 0.046]] },
  12: { name: 'Display P3', xy: [[0.68, 0.32], [0.265, 0.69], [0.15, 0.06]] },
};
/** SDR transfers, all decoded with the sRGB curve as still-image software does: BT.709, unspecified, BT.601, sRGB, BT.2020 10/12-bit. */
const NCLX_SDR_TRANSFERS = new Set([1, 2, 6, 13, 14, 15]);

/** A profile from 'nclx' codes, or null when unsupported (HDR, unknown primaries). Unspecified primaries (2) mean sRGB. */
export function nclxProfile(primaries: number, transfer: number): Profile | null {
  if (!NCLX_SDR_TRANSFERS.has(transfer)) return null;
  const p = NCLX_PRIMARIES[primaries === 2 ? 1 : primaries];
  if (!p) return null;
  return { toXyzD50: primariesToXyzD50(...p.xy), curves: [srgbDecode, srgbDecode, srgbDecode], description: p.name };
}

// ---------------------------------------------------------------------------
// ICC profiles (ICC.1:2010; v2 and v4 matrix/TRC RGB profiles)
// ---------------------------------------------------------------------------

const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

/** A matrix/TRC RGB profile, or null when the profile is of another kind (or damaged). */
export function iccProfile(icc: Uint8Array): Profile | null {
  try {
    if (icc.length < 132 || ascii(icc, 36, 4) !== 'acsp' || ascii(icc, 16, 4) !== 'RGB ' || ascii(icc, 20, 4) !== 'XYZ ') return null;
    const v = new DataView(icc.buffer, icc.byteOffset, icc.byteLength);
    const tags = new Map<string, { offset: number; size: number }>();
    const count = v.getUint32(128);
    for (let i = 0; i < count; i++) {
      const at = 132 + i * 12;
      tags.set(ascii(icc, at, 4), { offset: v.getUint32(at + 4), size: v.getUint32(at + 8) });
    }
    const s15 = (o: number) => v.getInt32(o) / 65536;
    const xyzTag = (sig: string): [number, number, number] | null => {
      const t = tags.get(sig);
      if (!t || ascii(icc, t.offset, 4) !== 'XYZ ') return null;
      return [s15(t.offset + 8), s15(t.offset + 12), s15(t.offset + 16)];
    };
    const r = xyzTag('rXYZ');
    const g = xyzTag('gXYZ');
    const b = xyzTag('bXYZ');
    const curves = ['rTRC', 'gTRC', 'bTRC'].map((sig) => {
      const t = tags.get(sig);
      return t ? curve(icc, v, t.offset) : null;
    });
    if (!r || !g || !b || curves.some((c) => !c)) return null;
    return {
      toXyzD50: [r[0], g[0], b[0], r[1], g[1], b[1], r[2], g[2], b[2]],
      curves: curves as [Curve, Curve, Curve],
      description: description(icc, v, tags.get('desc')?.offset) ?? 'ICC profile',
    };
  } catch {
    return null;
  }
}

function curve(icc: Uint8Array, v: DataView, o: number): Curve | null {
  const type = ascii(icc, o, 4);
  if (type === 'curv') {
    const n = v.getUint32(o + 8);
    if (n === 0) return (x) => x;
    if (n === 1) {
      const gamma = v.getUint16(o + 12) / 256;
      return (x) => x ** gamma;
    }
    const table = Array.from({ length: n }, (_, i) => v.getUint16(o + 12 + i * 2) / 65535);
    return (x) => {
      const p = Math.min(Math.max(x, 0), 1) * (n - 1);
      const i = Math.min(Math.floor(p), n - 2);
      return table[i]! + (table[i + 1]! - table[i]!) * (p - i);
    };
  }
  if (type === 'para') {
    const fn = v.getUint16(o + 8);
    const p = Array.from({ length: [1, 3, 4, 5, 7][fn] ?? 0 }, (_, i) => v.getInt32(o + 12 + i * 4) / 65536);
    const [g = 1, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = p;
    switch (fn) {
      case 0:
        return (x) => x ** g;
      case 1:
        return (x) => (x >= -b / a ? (a * x + b) ** g : 0);
      case 2:
        return (x) => (x >= -b / a ? (a * x + b) ** g + c : c);
      case 3:
        return (x) => (x >= d ? (a * x + b) ** g : c * x);
      case 4:
        return (x) => (x >= d ? (a * x + b) ** g + e : c * x + f);
    }
  }
  return null;
}

function description(icc: Uint8Array, v: DataView, o: number | undefined): string | undefined {
  if (o === undefined) return undefined;
  const type = ascii(icc, o, 4);
  if (type === 'desc') {
    const n = v.getUint32(o + 8);
    return ascii(icc, o + 12, Math.max(0, n - 1)) || undefined;
  }
  if (type === 'mluc' && v.getUint32(o + 8) > 0) {
    const len = v.getUint32(o + 20);
    const at = o + v.getUint32(o + 24);
    let s = '';
    for (let i = 0; i + 1 < len; i += 2) s += String.fromCharCode(v.getUint16(at + i));
    return s || undefined;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------

/** Whether a profile is sRGB, within rounding: then there is nothing to convert. */
export function isSrgb(p: Profile): boolean {
  if (p.toXyzD50.some((x, i) => Math.abs(x - SRGB_PRIMARIES[i]!) > 0.003)) return false;
  for (let i = 1; i < 16; i++) {
    const x = i / 16;
    if (p.curves.some((c) => Math.abs(c(x) - srgbDecode(x)) > 0.002)) return false;
  }
  return true;
}

/**
 * A converter from `profile` to sRGB, or null when none is needed. Relative
 * colorimetric: colours outside sRGB are clipped, as browsers do when they
 * show a wide-gamut image on an sRGB canvas.
 */
export function converterToSrgb(profile: Profile): Converter | null {
  if (isSrgb(profile)) return null;
  const m = mul(invert(SRGB_PRIMARIES), profile.toXyzD50);
  const decode = profile.curves.map((c) => Float32Array.from({ length: 256 }, (_, i) => c(i / 255)));
  const SIZE = 4096;
  const encode = Uint8ClampedArray.from({ length: SIZE + 1 }, (_, i) => Math.round(srgbEncode(i / SIZE) * 255));
  const [r0, g0, b0] = decode as [Float32Array, Float32Array, Float32Array];
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = m;
  const out = (x: number) => encode[x <= 0 ? 0 : x >= 1 ? SIZE : Math.round(x * SIZE)]!;
  return (px) => {
    for (let i = 0; i < px.length; i += 4) {
      const r = r0[px[i]!]!;
      const g = g0[px[i + 1]!]!;
      const b = b0[px[i + 2]!]!;
      px[i] = out(m0 * r + m1 * g + m2 * b);
      px[i + 1] = out(m3 * r + m4 * g + m5 * b);
      px[i + 2] = out(m6 * r + m7 * g + m8 * b);
    }
  };
}

/** The profile a HEIF 'colr' declares: its ICC profile when usable, else its 'nclx' codes. Null when it declares none we handle. */
export function profileFromColr(colr: { icc?: Uint8Array; nclx?: { primaries: number; transfer: number } }): Profile | null {
  const icc = colr.icc ? iccProfile(colr.icc) : null;
  if (icc) return icc;
  return colr.nclx ? nclxProfile(colr.nclx.primaries, colr.nclx.transfer) : null;
}
