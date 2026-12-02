"""Draw the app icon source (desktop/app-icon.png, 1024 px) with Pillow: the CreativeStudio monogram, a bold C
with the purple dot in its opening, on a dark rounded tile that matches the app's near-black glass look (the
geometry on a 200-unit grid scaled by 5.12, like the UI's BrandMark). Then `npm run tauri icon app-icon.png` in
desktop/ writes every size into src-tauri/icons/. `--preview <file>` also writes a sheet of the icon at the sizes
Windows shows (256 down to 16) on a light and a dark background, to judge it before using it.

    python installer/make_icon.py [--preview installer/icon-preview.png]
"""
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parents[1] / "desktop" / "app-icon.png"
S = 1024
K = S / 200                     # the brand grid
TILE_TOP, TILE_BOTTOM = (38, 38, 44), (12, 12, 15)     # the app's floor, lit from the top
GLYPH = (245, 245, 247, 255)    # --ink
DOT = (155, 61, 200, 255)       # --accent
TILE_RADIUS = 46
C_CENTER, C_RADIUS, C_STROKE, C_GAP = (98, 100), 47, 30, 46      # mid-stroke radius, stroke, half-opening in degrees
DOT_AT, DOT_R = (146, 100), 18


def tile():
    """The rounded dark tile with a vertical gradient and a hairline top highlight."""
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    grad = Image.new("RGBA", (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        t = y / (S - 1)
        c = tuple(round(TILE_TOP[i] + (TILE_BOTTOM[i] - TILE_TOP[i]) * t) for i in range(3)) + (255,)
        gd.line([(0, y), (S, y)], fill=c)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=TILE_RADIUS * K, fill=255)
    img.paste(grad, (0, 0), mask)
    hi = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(hi).rounded_rectangle((0, 0, S - 1, S - 1), radius=TILE_RADIUS * K, outline=(255, 255, 255, 28), width=round(1.2 * K))
    img.alpha_composite(hi)
    return img


def monogram(img):
    """The C: an arc with rounded ends, open to the right, the purple dot in the opening."""
    cx, cy = C_CENTER[0] * K, C_CENTER[1] * K
    r, w = C_RADIUS * K, C_STROKE * K
    R = r + w / 2                                        # Pillow's arc strokes inward from its box: box = the outer edge
    box = (cx - R, cy - R, cx + R, cy + R)

    def stroke(draw, fill):
        draw.arc(box, start=C_GAP, end=360 - C_GAP, fill=fill, width=round(w))
        for a in (C_GAP, 360 - C_GAP):                   # rounded ends, centred on the stroke
            ex, ey = cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))
            draw.ellipse((ex - w / 2, ey - w / 2, ex + w / 2, ey + w / 2), fill=fill)

    # a soft shadow under the glyph, so it reads on the gradient
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    stroke(ImageDraw.Draw(shadow), (0, 0, 0, 110))
    shadow = shadow.filter(ImageFilter.GaussianBlur(14))
    img.alpha_composite(shadow, (0, round(2 * K)))
    d = ImageDraw.Draw(img)
    stroke(d, GLYPH)
    dx, dy, dr = DOT_AT[0] * K, DOT_AT[1] * K, DOT_R * K
    d.ellipse((dx - dr, dy - dr, dx + dr, dy + dr), fill=DOT)
    return img


def preview(icon, out):
    """The icon at Windows' sizes on light and dark, with a taskbar-like strip at 32 and 16 px."""
    sizes = [256, 128, 64, 48, 32, 24, 16]
    pad, gap = 28, 24
    width = pad * 2 + sum(sizes) + gap * (len(sizes) - 1)
    rows = [(242, 242, 245), (18, 18, 22)]
    sheet = Image.new("RGB", (width, pad * 2 + 256 * 2 + gap), rows[0])
    sd = ImageDraw.Draw(sheet)
    sd.rectangle((0, pad + 256 + gap // 2, width, sheet.height), fill=rows[1])
    for row, bg in enumerate(rows):
        x = pad
        y0 = pad + row * (256 + gap)
        for s in sizes:
            small = icon.resize((s, s), Image.LANCZOS)
            sheet.paste(small, (x, y0 + 256 - s), small)
            x += s + gap
    sheet.save(out)
    return out


if __name__ == "__main__":
    icon = monogram(tile())
    icon.save(OUT)
    print(OUT)
    if "--preview" in sys.argv:
        print(preview(icon, Path(sys.argv[sys.argv.index("--preview") + 1])))
