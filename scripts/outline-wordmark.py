"""Outline the Unsent wordmark from Inter Display, so the logo needs no font.

Usage: python3 scripts/outline-wordmark.py [path/to/InterDisplay-SemiBold.otf]
Needs fontTools (pip install fonttools). Prints JSON: {"width", "height", "baseline", "d"},
in units where the x-height is 100. Paste the result into src/brand/wordmark.ts.
Inter is licensed under the SIL Open Font License; outlined artwork made from it may be used freely.
"""
import json
import sys

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

TEXT = 'unsent'
TRACKING = -0.015  # em; Inter Display is already tight at display sizes

font_path = sys.argv[1] if len(sys.argv) > 1 else '/usr/share/fonts/opentype/inter/InterDisplay-SemiBold.otf'
font = TTFont(font_path)
glyphs = font.getGlyphSet()
cmap = font.getBestCmap()
upm = font['head'].unitsPerEm
x_height = font['OS/2'].sxHeight
scale = 100 / x_height

# Lay out with advance widths plus tracking; collect bounds in font units (y up).
x = 0.0
placed = []
for ch in TEXT:
    name = cmap[ord(ch)]
    placed.append((name, x))
    x += glyphs[name].width + TRACKING * upm
bounds = BoundsPen(glyphs)
for name, dx in placed:
    glyphs[name].draw(TransformPen(bounds, (1, 0, 0, 1, dx, 0)))
xmin, ymin, xmax, ymax = bounds.bounds

# Flip y, move the ink box to the origin, scale so the x-height is 100.
pen = SVGPathPen(glyphs, ntos=lambda v: f'{v:.1f}'.rstrip('0').rstrip('.'))
for name, dx in placed:
    glyphs[name].draw(TransformPen(pen, (scale, 0, 0, -scale, (dx - xmin) * scale, ymax * scale)))
print(json.dumps({
    'width': round((xmax - xmin) * scale, 1),
    'height': round((ymax - ymin) * scale, 1),
    'baseline': round(ymax * scale, 1),
    'd': pen.getCommands(),
}))
