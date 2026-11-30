"""Builds the HEIC test fixtures in src/modules/image/fixtures/.

The images are synthetic (a gradient with a white block marking the top-left
corner), encoded by libheif with x265 through pillow-heif, the way iPhones
store photos: HEVC in a HEIF container, with EXIF metadata.

  * photo.heic: 64x48, upright, EXIF camera make and GPS position
  * rotated.heic: stored 64x48 with an 'irot' rotation, so it displays
    48x64 (portrait), like a phone photo taken upright

  * grid.heic, grid-transformed.heic: 2x2 grids of HEVC tiles, as iPhones
    store photos, with rotation, crop and mirroring (built by hand, below)

Run: python3 scripts/make-heic-fixtures.py   (needs pillow and pillow-heif)
"""
import os

import pillow_heif
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'modules', 'image', 'fixtures')
os.makedirs(OUT, exist_ok=True)


def picture(w, h):
    img = Image.new('RGB', (w, h))
    px = img.load()
    for y in range(h):
        for x in range(w):
            t = (x / (w - 1) + y / (h - 1)) / 2
            px[x, y] = (int(47 + (245 - 47) * t), int(91 + (166 - 91) * t), int(211 + (35 - 211) * t))
    for y in range(h // 4):
        for x in range(w // 4):
            px[x, y] = (255, 255, 255)
    return img


def exif(orientation=1):
    e = Image.Exif()
    e[0x010F] = 'UnsentTestCam'  # Make
    e[0x0112] = orientation
    gps = {1: 'N', 2: (52.0, 22.0, 0.0), 3: 'E', 4: (4.0, 53.0, 0.0)}
    e[0x8825] = gps
    return e.tobytes()


pillow_heif.register_heif_opener()
picture(64, 48).save(os.path.join(OUT, 'photo.heic'), quality=90, exif=exif())
# pillow-heif turns EXIF orientation 6 into a HEIF 'irot' transform, as cameras do.
picture(64, 48).save(os.path.join(OUT, 'rotated.heic'), quality=90, exif=exif(6))
print('wrote', sorted(os.listdir(OUT)))


# --- grid.heic, grid-transformed.heic --------------------------------------
# iPhones store photos as a grid of 512x512 HEVC tiles, with the rotation on
# the grid. pillow-heif doesn't write grids, so these are built by hand: four
# 64x64 tiles encoded by libheif/x265, put together as a 2x2 grid whose output
# is 128x96 (the bottom row is cropped), then transformed. libheif decodes
# each at the end, as a check that the file is valid; the unit tests use
# libheif's result as the reference for how the transformations apply.
import io
import struct


def box(kind, payload):
    return struct.pack('>I4s', 8 + len(payload), kind.encode()) + payload


def full(kind, version, flags, payload):
    return box(kind, bytes([version]) + flags.to_bytes(3, 'big') + payload)


def children(data, start, end):
    out, o = [], start
    while o + 8 <= end:
        size, kind = struct.unpack('>I4s', data[o:o + 8])
        out.append((kind.decode(), o + 8, o + size))
        o += size
    return out


def tile_parts(img):
    """Encode one tile and return its hvcC content and coded data."""
    buf = io.BytesIO()
    img.save(buf, format='HEIF', quality=90)
    data = buf.getvalue()
    top = {k: (s, e) for k, s, e in children(data, 0, len(data))}
    ms, me = top['meta']
    meta = {k: (s, e) for k, s, e in children(data, ms + 4, me)}
    ps, pe = meta['iprp']
    ipco = dict((k, (s, e)) for k, s, e in children(data, ps, pe))
    cs, ce = ipco['ipco']
    hvcc = next(data[s:e] for k, s, e in children(data, cs, ce) if k == 'hvcC')
    ls, le = meta['iloc']
    loc = data[ls:le]
    version = loc[0]
    sizes = loc[4]
    offset_size, length_size = sizes >> 4, sizes & 15
    base_size = loc[5] >> 4
    o = 6
    count = struct.unpack('>H', loc[o:o + 2])[0]
    o += 2
    assert count == 1, 'expected one item'
    o += 2  # item id
    if version >= 1:
        o += 2
    o += 2  # data reference
    base = int.from_bytes(loc[o:o + base_size], 'big') if base_size else 0
    o += base_size
    extents = struct.unpack('>H', loc[o:o + 2])[0]
    o += 2
    assert extents == 1
    off = int.from_bytes(loc[o:o + offset_size], 'big')
    o += offset_size
    length = int.from_bytes(loc[o:o + length_size], 'big')
    return hvcc, data[base + off:base + off + length]


full_img = picture(128, 128)
tiles = [tile_parts(full_img.crop((x, y, x + 64, y + 64))) for y in (0, 64) for x in (0, 64)]
assert all(t[0] == tiles[0][0] for t in tiles), 'tiles should share one HEVC configuration'

def grid_file(name, transforms, expected_size):
    """A 2x2 grid of the tiles, 128x96, with the given transformative properties on the grid (in order)."""
    ftyp = box('ftyp', b'heic' + b'\0\0\0\0' + b'mif1heicmiaf')
    hdlr = full('hdlr', 0, 0, b'\0\0\0\0pict' + b'\0' * 12 + b'\0')
    pitm = full('pitm', 0, 0, struct.pack('>H', 1))
    infe = [full('infe', 2, 0, struct.pack('>HH', 1, 0) + b'grid' + b'\0')]
    infe += [full('infe', 2, 1, struct.pack('>HH', i, 0) + b'hvc1' + b'\0') for i in range(2, 6)]
    iinf = full('iinf', 0, 0, struct.pack('>H', len(infe)) + b''.join(infe))
    iref = full('iref', 0, 0, box('dimg', struct.pack('>HH', 1, 4) + struct.pack('>HHHH', 2, 3, 4, 5)))
    props = [box('hvcC', tiles[0][0]), full('ispe', 0, 0, struct.pack('>II', 64, 64)), full('ispe', 0, 0, struct.pack('>II', 128, 96))]
    props += transforms
    ipco = box('ipco', b''.join(props))
    grid_props = [3] + [0x80 | (4 + i) for i in range(len(transforms))]  # ispe, then the transforms (essential)
    assoc = struct.pack('>HB', 1, len(grid_props)) + bytes(grid_props)
    for i in range(2, 6):
        assoc += struct.pack('>HB', i, 2) + bytes([0x80 | 1, 2])  # tile: hvcC (essential), ispe 64x64
    ipma = full('ipma', 0, 0, struct.pack('>I', 5) + assoc)
    iprp = box('iprp', ipco + ipma)
    grid_desc = bytes([0, 0, 1, 1]) + struct.pack('>HH', 128, 96)  # 2 rows, 2 columns, 128x96
    idat = box('idat', grid_desc)

    def build(mdat_start):
        entries = struct.pack('>HHHH', 1, 1, 0, 1) + struct.pack('>II', 0, len(grid_desc))  # grid in idat
        o = mdat_start
        for i, (_, coded) in enumerate(tiles, start=2):
            entries += struct.pack('>HHHH', i, 0, 0, 1) + struct.pack('>II', o, len(coded))
            o += len(coded)
        iloc = full('iloc', 1, 0, bytes([0x44, 0x00]) + struct.pack('>H', 5) + entries)
        meta = full('meta', 0, 0, hdlr + pitm + iinf + iref + iprp + idat + iloc)
        return ftyp + meta

    head = build(0)
    head = build(len(head) + 8)
    path = os.path.join(OUT, name)
    with open(path, 'wb') as f:
        f.write(head + box('mdat', b''.join(coded for _, coded in tiles)))
    check = Image.open(path)
    assert check.size == expected_size, (name, check.size)
    print(name, 'decodes as', check.size)


def clap(w, h, horiz_off=0, vert_off=0):
    return box('clap', struct.pack('>IIIIiIiI', w, 1, h, 1, horiz_off, 1, vert_off, 1))


# Rotated 270 degrees anti-clockwise, as an upright phone photo can be.
grid_file('grid.heic', [box('irot', bytes([3]))], (96, 128))
# Cropped to 100x80 (shifted 4 px right of centre), turned 90 degrees anti-clockwise, then mirrored.
grid_file('grid-transformed.heic', [clap(100, 80, 4, 0), box('irot', bytes([1])), box('imir', bytes([0]))], (80, 100))
