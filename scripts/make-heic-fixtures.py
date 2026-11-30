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


# --- display-p3.heic, p3-nclx.heic, display-p3.icc, display-p3.samples.json ---
# Wide-colour photos, as iPhones take them: pixel values in Display P3. One
# carries a Display P3 ICC profile ('colr' 'prof'), the other says the same
# with 'nclx' codes (primaries 12, sRGB transfer). The ICC profile is built
# here (v4, matrix/TRC, like Apple's), and LittleCMS (through PIL.ImageCms)
# converts sample colours from it to sRGB: the reference for Unsent's own
# conversion (src/modules/image/colour.test.ts).
import json

from PIL import ImageCms


def mat_mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def mat_inv(m):
    (a, b, c), (d, e, f), (g, h, i) = m
    det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
    return [[(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
            [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
            [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det]]


def xyz(x, y):
    return [x / y, 1.0, (1 - x - y) / y]


def rgb_to_xyz(prims, white):
    cols = [xyz(*p) for p in prims]
    m = [[cols[j][i] for j in range(3)] for i in range(3)]
    s = [sum(mat_inv(m)[i][k] * white[k] for k in range(3)) for i in range(3)]
    return [[m[i][j] * s[j] for j in range(3)] for i in range(3)]


D65 = xyz(0.3127, 0.3290)
D50 = [0.9642, 1.0, 0.8249]
BRADFORD = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]]


def adapt(src, dst):
    s = [sum(BRADFORD[i][k] * src[k] for k in range(3)) for i in range(3)]
    d = [sum(BRADFORD[i][k] * dst[k] for k in range(3)) for i in range(3)]
    return mat_mul(mat_inv(BRADFORD), mat_mul([[d[0] / s[0], 0, 0], [0, d[1] / s[1], 0], [0, 0, d[2] / s[2]]], BRADFORD))


CHAD = adapt(D65, D50)
P3_D50 = mat_mul(CHAD, rgb_to_xyz([(0.680, 0.320), (0.265, 0.690), (0.150, 0.060)], D65))


def s15(v):
    return struct.pack('>i', round(v * 65536))


def mluc(text):
    s = text.encode('utf-16-be')
    return b'mluc' + b'\0' * 4 + struct.pack('>II', 1, 12) + b'enUS' + struct.pack('>II', len(s), 28) + s


def xyz_tag(v):
    return b'XYZ ' + b'\0' * 4 + b''.join(s15(c) for c in v)


def icc_profile(name, rgb_xyz):
    srgb_curve = b'para' + b'\0' * 4 + struct.pack('>HH', 3, 0) + b''.join(s15(v) for v in (2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045))
    tags = [
        (b'desc', mluc(name)),
        (b'cprt', mluc('No copyright, use freely')),
        (b'wtpt', xyz_tag(D50)),
        (b'chad', b'sf32' + b'\0' * 4 + b''.join(s15(v) for row in CHAD for v in row)),
        (b'rXYZ', xyz_tag([rgb_xyz[i][0] for i in range(3)])),
        (b'gXYZ', xyz_tag([rgb_xyz[i][1] for i in range(3)])),
        (b'bXYZ', xyz_tag([rgb_xyz[i][2] for i in range(3)])),
        (b'rTRC', srgb_curve),
        (b'gTRC', srgb_curve),
        (b'bTRC', srgb_curve),
    ]
    table_end = 128 + 4 + 12 * len(tags)
    entries, data, offset = b'', b'', table_end
    for sig, body in tags:
        while len(body) % 4:
            body += b'\0'
        entries += sig + struct.pack('>II', offset, len(body))
        data += body
        offset += len(body)
    size = table_end + len(data)
    header = (struct.pack('>I', size) + b'\0' * 4 + bytes([4, 0x30, 0, 0]) + b'mntrRGB XYZ ' + struct.pack('>6H', 2024, 1, 1, 0, 0, 0)
              + b'acsp' + b'\0' * 4 + b'\0' * 4 + b'\0' * 8 + b'\0' * 8 + b'\0' * 4 + b''.join(s15(c) for c in D50) + b'\0' * 4 + b'\0' * 16 + b'\0' * 28)
    assert len(header) == 128
    return header + struct.pack('>I', len(tags)) + entries + data


p3_icc = icc_profile('Display P3 (Unsent test)', P3_D50)
with open(os.path.join(OUT, 'display-p3.icc'), 'wb') as f:
    f.write(p3_icc)
p3_profile = ImageCms.ImageCmsProfile(io.BytesIO(p3_icc))
srgb_profile = ImageCms.createProfile('sRGB')
p3_to_srgb = ImageCms.buildTransform(p3_profile, srgb_profile, 'RGB', 'RGB', renderingIntent=ImageCms.Intent.RELATIVE_COLORIMETRIC)

# The photo: flat patches of vivid P3 colours (one just outside sRGB, so it clips), and the white marker.
PATCHES = [(180, 120, 60), (60, 160, 90), (90, 90, 200), (200, 60, 120)]

# Sample colours: a 5x5x5 cube of P3 values and the photo's patches, converted by LittleCMS.
levels = [0, 64, 128, 192, 255]
samples = [(r, g, b) for r in levels for g in levels for b in levels] + PATCHES
row = Image.new('RGB', (len(samples), 1))
row.putdata(samples)
out = ImageCms.applyTransform(row, p3_to_srgb)
converted = [tuple(p) for p in (out.get_flattened_data() if hasattr(out, 'get_flattened_data') else out.getdata())]
with open(os.path.join(OUT, 'display-p3.samples.json'), 'w') as f:
    json.dump({'from': 'Display P3 (display-p3.icc)', 'to': 'sRGB', 'by': f'LittleCMS {ImageCms.core.littlecms_version}, relative colorimetric',
               'samples': [{'p3': list(p), 'srgb': list(s)} for p, s in zip(samples, converted)]}, f, indent=0)



def wide_photo():
    img = Image.new('RGB', (64, 48), (128, 128, 128))
    for i, colour in enumerate(PATCHES):
        x, y = (i % 2) * 32, (i // 2) * 24
        img.paste(colour, (x, y, x + 32, y + 24))
    img.paste((255, 255, 255), (0, 0, 8, 8))
    return img


wide_photo().save(os.path.join(OUT, 'display-p3.heic'), quality=95, icc_profile=p3_icc, save_nclx_profile=False)
wide_photo().save(os.path.join(OUT, 'p3-nclx.heic'), quality=95, color_primaries=12, transfer_characteristics=13, matrix_coefficients=6, full_range_flag=1)
for name in ('display-p3.heic', 'p3-nclx.heic'):
    check = Image.open(os.path.join(OUT, name))
    assert check.size == (64, 48), (name, check.size)
    print(name, 'decodes as', check.size, 'icc' if check.info.get('icc_profile') else '', check.info.get('nclx_profile', ''))
