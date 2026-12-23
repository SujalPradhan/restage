"""python logos.py <out_dir> <fonts_dir>: draws the demo brand logos. Needs fonttools."""
import sys
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

out, fonts = sys.argv[1:3]
num = lambda v: f"{v:.2f}".rstrip("0").rstrip(".")


def word(text, weight, size, x, base, tracking=0, kern={}):
    font = instantiateVariableFont(TTFont(f"{fonts}/Montserrat.ttf"), {"wght": weight})
    glyphs, cmap = font.getGlyphSet(), font.getBestCmap()
    k = size / font["head"].unitsPerEm
    pen = SVGPathPen(glyphs, ntos=num)
    edge = BoundsPen(glyphs)
    for i, c in enumerate(text):
        g, t = glyphs[cmap[ord(c)]], (k, 0, 0, -k, x, base)
        g.draw(TransformPen(pen, t))
        g.draw(TransformPen(edge, t))
        x += g.width * k + tracking + kern.get(text[i:i + 2], 0)
    return pen.getCommands(), edge.bounds[2]


def pill(x, y, w, h, fill):
    return f'<rect x="{num(x)}" y="{num(y)}" width="{num(w)}" height="{num(h)}" rx="{num(w / 2)}" fill="{fill}"/>'


def stroke(x0, y0, x1, y1, r, fill):
    k = r / ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** .5
    nx, ny = (y1 - y0) * k, (x0 - x1) * k
    p = [num(v) for v in (x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny)]
    arc = f"A{num(r)} {num(r)} 0 0 1 "
    return f'<path d="M{p[0]} {p[1]}L{p[2]} {p[3]}{arc}{p[4]} {p[5]}L{p[6]} {p[7]}{arc}{p[0]} {p[1]}z" fill="{fill}"/>'


def velquist(ink, light):
    bars = "".join(pill(4 + 17.5 * i, 12, 11, h, "#FF5A36") for i, h in enumerate((26, 51, 76, 51, 26)))
    return bars, word("velquist", 700, 64, 108, 70, -1.2)


def ortavo(ink, light):
    blue, gold = ("#6FA8FF" if light else "#1F6FEB"), ("#E3BE77" if light else "#C8A25A")
    ring = f'<path d="M46 11.5a42.5 42.5 0 1 0 42.5 42.5h-17a25.5 25.5 0 1 1-25.5-25.5z" fill="{blue}"/>'
    wedge = f'<path d="M55 2.5a42.5 42.5 0 0 1 42.5 42.5h-17a25.5 25.5 0 0 0-25.5-25.5z" fill="{gold}"/>'
    return ring + wedge, word("ORTAVO", 600, 58, 118, 71, 5, {"TA": -5.5, "AV": -6.5, "VO": -2.2, "RT": -1.5})


def numbrae(ink, light):
    teal, deep = ("#35D0BF" if light else "#19B5A5"), ("#8FE9DF" if light else "#0B4F5C")
    mark = pill(8, 12, 19, 76, teal) + pill(63, 41, 19, 47, teal)
    mark += stroke(17.5, 21.5, 72.5, 78.5, 9.5, deep) + f'<circle cx="72.5" cy="21.5" r="10.5" fill="#F2A65A"/>'
    return mark, word("Numbrae", 600, 62, 104, 71, -.6)


for make, name, dark in ((velquist, "Velquist", "#15171C"), (ortavo, "Ortavo", "#0E2A47"), (numbrae, "Numbrae", "#0B3B46")):
    for suffix, ink in (("", dark), ("-light", "#FFFFFF")):
        mark, (path, right) = make(ink, bool(suffix))
        w = round(right) + 4
        with open(f"{out}/{make.__name__}{suffix}.svg", "w") as f:
            f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} 100" width="{w * 4}" height="400" role="img" aria-label="{name}">{mark}<path d="{path}" fill="{ink}"/></svg>\n')
