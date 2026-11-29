"""Builds the HEIC test fixtures in src/modules/image/fixtures/.

The images are synthetic (a gradient with a white block marking the top-left
corner), encoded by libheif with x265 through pillow-heif, the way iPhones
store photos: HEVC in a HEIF container, with EXIF metadata.

  * photo.heic: 64x48, upright, EXIF camera make and GPS position
  * rotated.heic: stored 64x48 with an 'irot' rotation, so it displays
    48x64 (portrait), like a phone photo taken upright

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
