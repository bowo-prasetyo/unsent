import { tm } from '../../i18n/messages';
/**
 * A reader for the HEIF container (ISO/IEC 23008-12), enough to find the
 * HEVC data of a HEIC photo and how its pieces fit together, so the browser's
 * own video decoder can decode it (webcodecsHeic.ts). Pure byte parsing: no
 * decoding, no browser APIs.
 *
 * A HEIC photo is a set of items described in the 'meta' box:
 * - 'hvc1' items hold HEVC-coded pictures (one keyframe each);
 * - a 'grid' item puts several of them together (iPhones store 512×512 tiles);
 * - properties ('ipco', associated through 'ipma') give each item its
 *   decoder configuration ('hvcC'), size ('ispe'), crop ('clap'),
 *   rotation ('irot') and mirroring ('imir');
 * - 'iloc' says where each item's bytes are; 'iref' links a grid to its tiles.
 */

export interface Box {
  type: string;
  /** Where the box's content starts (after size and type). */
  start: number;
  end: number;
}

const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

export class HeifError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HeifError';
  }
}

/** The boxes in bytes[from, to). */
export function boxes(bytes: Uint8Array, from: number, to: number): Box[] {
  const v = view(bytes);
  const out: Box[] = [];
  let o = from;
  while (o + 8 <= to) {
    let size = v.getUint32(o);
    let header = 8;
    if (size === 1) {
      if (o + 16 > to) break;
      size = Number(v.getBigUint64(o + 8));
      header = 16;
    } else if (size === 0) {
      size = to - o;
    }
    if (size < header) break;
    out.push({ type: ascii(bytes, o + 4, 4), start: o + header, end: Math.min(o + size, to) });
    o += size;
  }
  return out;
}

/** A sequential reader over one box's content. */
class Reader {
  private readonly v: DataView;
  constructor(
    private readonly bytes: Uint8Array,
    public o: number,
    private readonly end: number,
  ) {
    this.v = view(bytes);
  }
  private need(n: number) {
    if (this.o + n > this.end) throw new HeifError(tm('tools.code.heif.fileCutShort', 'the file is cut short or damaged'));
  }
  u8() {
    this.need(1);
    return this.v.getUint8(this.o++);
  }
  u16() {
    this.need(2);
    const x = this.v.getUint16(this.o);
    this.o += 2;
    return x;
  }
  u32() {
    this.need(4);
    const x = this.v.getUint32(this.o);
    this.o += 4;
    return x;
  }
  /** An unsigned integer of 0, 4 or 8 bytes (iloc sizes). */
  uint(size: number): number {
    if (size === 0) return 0;
    if (size === 4) return this.u32();
    if (size === 8) {
      this.need(8);
      const x = Number(this.v.getBigUint64(this.o));
      this.o += 8;
      return x;
    }
    throw new HeifError(tm('tools.code.heif.unsupportedFieldSize', 'unsupported field size {{size}}', { size }));
  }
  fourcc() {
    this.need(4);
    const s = ascii(this.bytes, this.o, 4);
    this.o += 4;
    return s;
  }
}

export type Property =
  | { type: 'hvcC'; /** HEVCDecoderConfigurationRecord: the box content, as WebCodecs wants it. */ config: Uint8Array }
  | { type: 'ispe'; width: number; height: number }
  /** Rotation anti-clockwise, in quarter turns. */
  | { type: 'irot'; quarterTurns: number }
  /** 0: flip top to bottom; 1: flip left to right (as libheif reads it). */
  | { type: 'imir'; axis: number }
  | { type: 'clap'; width: number; height: number; horizOff: number; vertOff: number }
  /** Colour: 'nclx' codes (ITU-T H.273), or an ICC profile ('prof' restricted, 'rICC' full). */
  | { type: 'colr'; nclx?: { primaries: number; transfer: number; matrix: number; fullRange: boolean }; icc?: Uint8Array }
  | { type: 'other'; name: string };

export interface Extent {
  offset: number;
  length: number;
}

export interface Item {
  id: number;
  type: string;
  hidden: boolean;
  /** Associated properties, in association order (transformations apply in this order). */
  properties: Property[];
  /** Where the item's bytes are: in the file (method 0) or in the 'idat' box (method 1). */
  construction: number;
  extents: Extent[];
}

export interface HeifFile {
  primary: number;
  items: Map<number, Item>;
  /** References by type: dimg (grid → tiles, in order), thmb, auxl, cdsc… */
  refs: { type: string; from: number; to: number[] }[];
  /** The 'idat' box's content, for items stored inside 'meta'. */
  idat?: { start: number; end: number };
}

function parseProperty(bytes: Uint8Array, box: Box): Property {
  const r = new Reader(bytes, box.start, box.end);
  switch (box.type) {
    case 'hvcC':
      return { type: 'hvcC', config: bytes.slice(box.start, box.end) };
    case 'ispe':
      r.u32(); // version, flags
      return { type: 'ispe', width: r.u32(), height: r.u32() };
    case 'irot':
      return { type: 'irot', quarterTurns: r.u8() & 3 };
    case 'imir':
      return { type: 'imir', axis: r.u8() & 1 };
    case 'colr': {
      const kind = r.fourcc();
      if (kind === 'nclx') return { type: 'colr', nclx: { primaries: r.u16(), transfer: r.u16(), matrix: r.u16(), fullRange: (r.u8() & 0x80) !== 0 } };
      if (kind === 'prof' || kind === 'rICC') return { type: 'colr', icc: bytes.slice(r.o, box.end) };
      return { type: 'other', name: `colr ${kind}` };
    }
    case 'clap': {
      const wn = r.u32();
      const wd = r.u32();
      const hn = r.u32();
      const hd = r.u32();
      const hon = r.u32() | 0; // signed
      const hod = r.u32();
      const von = r.u32() | 0;
      const vod = r.u32();
      return { type: 'clap', width: wn / wd, height: hn / hd, horizOff: hon / hod, vertOff: von / vod };
    }
    default:
      return { type: 'other', name: box.type };
  }
}

/** Read the item structure from the 'meta' box. Needs only the start of the file, not the image data. */
export function parseHeif(bytes: Uint8Array): HeifFile {
  const meta = boxes(bytes, 0, bytes.length).find((b) => b.type === 'meta');
  if (!meta) throw new HeifError(tm('tools.code.heif.hasHeifMeta', 'it has no HEIF "meta" box'));
  const children = boxes(bytes, meta.start + 4, meta.end); // FullBox: version and flags first
  const find = (type: string) => children.find((b) => b.type === type);

  const pitm = find('pitm');
  if (!pitm) throw new HeifError(tm('tools.code.heif.hasPrimaryImage', 'it has no primary image'));
  const pr = new Reader(bytes, pitm.start, pitm.end);
  const primary = pr.u8() === 0 ? (pr.o += 3, pr.u16()) : (pr.o += 3, pr.u32());

  const items = new Map<number, Item>();
  const item = (id: number) => {
    let it = items.get(id);
    if (!it) items.set(id, (it = { id, type: '', hidden: false, properties: [], construction: 0, extents: [] }));
    return it;
  };

  // iinf: item types.
  const iinf = find('iinf');
  if (iinf) {
    const version = bytes[iinf.start]!;
    const skip = 4 + (version === 0 ? 2 : 4);
    for (const infe of boxes(bytes, iinf.start + skip, iinf.end).filter((b) => b.type === 'infe')) {
      const r = new Reader(bytes, infe.start, infe.end);
      const v = r.u8();
      const flags = (r.u8() << 16) | (r.u8() << 8) | r.u8();
      if (v < 2) continue; // Version 0/1 entries predate item types; HEIC uses 2 or 3.
      const id = v === 2 ? r.u16() : r.u32();
      r.u16(); // protection index
      const it = item(id);
      it.type = r.fourcc();
      it.hidden = (flags & 1) === 1;
    }
  }

  // iloc: where each item's bytes are.
  const iloc = find('iloc');
  if (iloc) {
    const r = new Reader(bytes, iloc.start, iloc.end);
    const version = r.u8();
    r.o += 3;
    const a = r.u8();
    const b = r.u8();
    const offsetSize = a >> 4;
    const lengthSize = a & 15;
    const baseOffsetSize = b >> 4;
    const indexSize = version >= 1 ? b & 15 : 0;
    const count = version < 2 ? r.u16() : r.u32();
    for (let i = 0; i < count; i++) {
      const id = version < 2 ? r.u16() : r.u32();
      const construction = version >= 1 ? r.u16() & 15 : 0;
      r.u16(); // data reference index (0: this file)
      const base = r.uint(baseOffsetSize);
      const extentCount = r.u16();
      const extents: Extent[] = [];
      for (let e = 0; e < extentCount; e++) {
        r.uint(indexSize);
        const offset = r.uint(offsetSize);
        const length = r.uint(lengthSize);
        extents.push({ offset: base + offset, length });
      }
      const it = item(id);
      it.construction = construction;
      it.extents = extents;
    }
  }

  // iref: links between items.
  const refs: HeifFile['refs'] = [];
  const iref = find('iref');
  if (iref) {
    const version = bytes[iref.start]!;
    for (const ref of boxes(bytes, iref.start + 4, iref.end)) {
      const r = new Reader(bytes, ref.start, ref.end);
      const from = version === 0 ? r.u16() : r.u32();
      const n = r.u16();
      const to: number[] = [];
      for (let i = 0; i < n; i++) to.push(version === 0 ? r.u16() : r.u32());
      refs.push({ type: ref.type, from, to });
    }
  }

  // iprp: properties and which items they belong to.
  const iprp = find('iprp');
  if (iprp) {
    const inIprp = boxes(bytes, iprp.start, iprp.end);
    const ipco = inIprp.find((b) => b.type === 'ipco');
    const properties = ipco ? boxes(bytes, ipco.start, ipco.end).map((b) => parseProperty(bytes, b)) : [];
    for (const ipma of inIprp.filter((b) => b.type === 'ipma')) {
      const r = new Reader(bytes, ipma.start, ipma.end);
      const version = r.u8();
      const flags = (r.u8() << 16) | (r.u8() << 8) | r.u8();
      const n = r.u32();
      for (let e = 0; e < n; e++) {
        const id = version < 1 ? r.u16() : r.u32();
        const count = r.u8();
        for (let k = 0; k < count; k++) {
          const index = flags & 1 ? r.u16() & 0x7fff : r.u8() & 0x7f;
          const prop = properties[index - 1];
          if (prop) item(id).properties.push(prop);
        }
      }
    }
  }

  const idat = find('idat');
  return { primary, items, refs, idat: idat ? { start: idat.start, end: idat.end } : undefined };
}

/** An item's bytes, joined from its extents. */
export function itemData(bytes: Uint8Array, file: HeifFile, it: Item): Uint8Array {
  const base = it.construction === 1 ? (file.idat?.start ?? NaN) : 0;
  if (it.construction > 1 || Number.isNaN(base)) throw new HeifError(tm('tools.code.heif.itemStoredWay', 'item {{id}} is stored in a way this reader does not support', { id: it.id }));
  // One extent with length 0 means "to the end of the file" (or of idat).
  const ranges = it.extents.map((e) => {
    const start = base + e.offset;
    const end = e.length === 0 ? (it.construction === 1 ? file.idat!.end : bytes.length) : start + e.length;
    if (end > bytes.length) throw new HeifError(tm('tools.code.heif.fileCutShort', 'the file is cut short or damaged'));
    return [start, end] as const;
  });
  if (ranges.length === 1) return bytes.subarray(ranges[0]![0], ranges[0]![1]);
  const out = new Uint8Array(ranges.reduce((n, [s, e]) => n + e - s, 0));
  let o = 0;
  for (const [s, e] of ranges) {
    out.set(bytes.subarray(s, e), o);
    o += e - s;
  }
  return out;
}

/** The EXIF block of the primary image ('Exif' item linked by 'cdsc'), as TIFF bytes, or null. */
export function heifExif(bytes: Uint8Array): Uint8Array | null {
  const file = parseHeif(bytes);
  const ids = file.refs.filter((r) => r.type === 'cdsc' && r.to.includes(file.primary)).map((r) => r.from);
  const it = ids.map((id) => file.items.get(id)).find((i) => i?.type === 'Exif');
  if (!it) return null;
  const data = itemData(bytes, file, it);
  if (data.length < 12) return null;
  // A 4-byte offset to the TIFF header, which may follow an "Exif\0\0" prefix.
  const at = 4 + new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0);
  return at + 8 <= data.length ? data.subarray(at) : null;
}

const prop = <T extends Property['type']>(it: Item, type: T) => it.properties.find((p) => p.type === type) as Extract<Property, { type: T }> | undefined;

export type Transform = Extract<Property, { type: 'irot' | 'imir' | 'clap' }>;

export interface HeicPlan {
  /** The decoder configuration of the tiles (all tiles of a HEIC share one). */
  hvcC: Uint8Array;
  /** Tile size as coded. */
  tileWidth: number;
  tileHeight: number;
  /** The image the tiles make, before transformations. */
  width: number;
  height: number;
  /** Coded tiles and where their top-left corners go. */
  tiles: { data: Uint8Array; x: number; y: number }[];
  /** Crop, rotation and mirroring, applied in this order. */
  transforms: Transform[];
  /** The colour space the pixels are in: the image's own 'colr' properties, else its tiles'. An ICC profile takes precedence over 'nclx'. */
  colour: { nclx?: { primaries: number; transfer: number; matrix: number; fullRange: boolean }; icc?: Uint8Array };
}

/** The colour properties of an item, ICC and nclx merged (an item may have one of each). */
function colourOf(...items: Item[]) {
  for (const it of items) {
    const colr = it.properties.filter((p): p is Extract<Property, { type: 'colr' }> => p.type === 'colr');
    if (colr.length) return { icc: colr.find((c) => c.icc)?.icc, nclx: colr.find((c) => c.nclx)?.nclx };
  }
  return {};
}

/**
 * How to decode a HEIC photo's primary image: one coded picture, or a grid
 * of them; then which transformations to apply.
 */
export function planHeic(bytes: Uint8Array): HeicPlan {
  const file = parseHeif(bytes);
  const primary = file.items.get(file.primary);
  if (!primary) throw new HeifError(tm('tools.code.heif.primaryImageMissing', 'its primary image is missing'));
  const transforms = primary.properties.filter((p): p is Transform => p.type === 'irot' || p.type === 'imir' || p.type === 'clap');

  const coded = (it: Item) => {
    if (it.type !== 'hvc1') throw new HeifError(it.type === 'av01' ? tm('tools.code.heif.avif', 'it is an AVIF image') : tm('tools.code.heif.notHevc', 'its pictures are coded as "{{type}}", not HEVC', { type: it.type }));
    const hvcC = prop(it, 'hvcC');
    const ispe = prop(it, 'ispe');
    if (!hvcC || !ispe) throw new HeifError(tm('tools.code.heif.pictureMissingDecoder', 'a picture is missing its decoder configuration or size'));
    return { hvcC: hvcC.config, width: ispe.width, height: ispe.height, data: itemData(bytes, file, it) };
  };

  if (primary.type === 'hvc1') {
    const p = coded(primary);
    return { hvcC: p.hvcC, tileWidth: p.width, tileHeight: p.height, width: p.width, height: p.height, tiles: [{ data: p.data, x: 0, y: 0 }], transforms, colour: colourOf(primary) };
  }
  if (primary.type !== 'grid') throw new HeifError(tm('tools.code.heif.mainImageItem', 'its main image is a "{{type}}" item, which is not supported', { type: primary.type }));

  // ImageGrid: version, flags, rows−1, columns−1, output width and height (16 or 32 bits).
  const g = itemData(bytes, file, primary);
  const r = new Reader(g, 0, g.length);
  r.u8();
  const flags = r.u8();
  const rows = r.u8() + 1;
  const columns = r.u8() + 1;
  const width = flags & 1 ? r.u32() : r.u16();
  const height = flags & 1 ? r.u32() : r.u16();
  const ids = file.refs.find((x) => x.type === 'dimg' && x.from === primary.id)?.to ?? [];
  if (ids.length !== rows * columns) throw new HeifError(tm('tools.code.heif.gridNeedsTiles', 'its grid needs {{needed}} tiles but has {{has}}', { needed: rows * columns, has: ids.length }));
  const tileItems = ids.map((id) => {
    const it = file.items.get(id);
    if (!it) throw new HeifError(tm('tools.code.heif.tileMissing', 'tile {{id}} is missing', { id }));
    return it;
  });
  const tiles = tileItems.map(coded);
  const first = tiles[0]!;
  if (tiles.some((t) => t.width !== first.width || t.height !== first.height)) throw new HeifError(tm('tools.code.heif.gridTilesDiffer', 'its grid tiles differ in size'));
  return {
    hvcC: first.hvcC,
    tileWidth: first.width,
    tileHeight: first.height,
    width,
    height,
    tiles: tiles.map((t, i) => ({ data: t.data, x: (i % columns) * first.width, y: Math.floor(i / columns) * first.height })),
    transforms,
    colour: colourOf(primary, tileItems[0]!),
  };
}

/**
 * The WebCodecs codec string for an HEVC decoder configuration, as defined
 * in ISO/IEC 14496-15 Annex E: e.g. "hvc1.1.6.L93.B0" for Main profile,
 * level 3.1.
 */
export function hevcCodecString(hvcC: Uint8Array): string {
  if (hvcC.length < 13) throw new HeifError(tm('tools.code.heif.hevcConfigurationToo', 'its HEVC configuration is too short'));
  const v = view(hvcC);
  const b1 = hvcC[1]!;
  const space = b1 >> 6;
  const tier = (b1 >> 5) & 1;
  const profile = b1 & 31;
  const compat = v.getUint32(2);
  // The compatibility flags are written in reverse bit order.
  let reversed = 0;
  for (let i = 0; i < 32; i++) if (compat & (1 << i)) reversed |= 1 << (31 - i);
  const constraints = [...hvcC.subarray(6, 12)];
  while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop();
  const level = hvcC[12]!;
  const parts = [
    'hvc1',
    `${['', 'A', 'B', 'C'][space]}${profile}`,
    (reversed >>> 0).toString(16).toUpperCase(),
    `${tier ? 'H' : 'L'}${level}`,
    ...constraints.map((c) => c.toString(16).toUpperCase()),
  ];
  return parts.join('.');
}

/**
 * The tile data as an Annex B byte stream (start codes instead of length
 * prefixes), with the parameter sets from the configuration in front: what a
 * standalone HEVC decoder such as ffmpeg reads. Used by tests to check the
 * extraction against an independent decoder.
 */
export function annexB(hvcC: Uint8Array, sample: Uint8Array): Uint8Array {
  const v = view(hvcC);
  const lengthSize = (hvcC[21]! & 3) + 1;
  const parts: Uint8Array[] = [];
  const start = new Uint8Array([0, 0, 0, 1]);
  let o = 23;
  const arrays = hvcC[22]!;
  for (let a = 0; a < arrays; a++) {
    o += 1; // array_completeness, NAL type
    const n = v.getUint16(o);
    o += 2;
    for (let k = 0; k < n; k++) {
      const len = v.getUint16(o);
      o += 2;
      parts.push(start, hvcC.subarray(o, o + len));
      o += len;
    }
  }
  const s = view(sample);
  for (let p = 0; p < sample.length; ) {
    let len = 0;
    for (let i = 0; i < lengthSize; i++) len = len * 256 + s.getUint8(p + i);
    p += lengthSize;
    parts.push(start, sample.subarray(p, p + len));
    p += len;
  }
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let w = 0;
  for (const x of parts) {
    out.set(x, w);
    w += x.length;
  }
  return out;
}
