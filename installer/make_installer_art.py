"""The installer's two bitmaps, drawn with Pillow from the icon's own geometry (installer/make_icon.py):
  desktop/src-tauri/installer/header.bmp   150 x 57   the strip at the top of the installer's pages
  desktop/src-tauri/installer/sidebar.bmp  164 x 314  the panel on the left of the welcome and finish pages
Both are 24-bit BMPs on the app's dark floor, with the C monogram and the name in Segoe UI (the font every
Windows PC has; only the bitmaps ship, not the font).

    python installer/make_installer_art.py
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
from make_icon import DOT, DOT_AT, DOT_R, GLYPH, K, S, monogram, tile  # noqa: E402

OUT = Path(__file__).resolve().parents[1] / "desktop" / "src-tauri" / "installer"
FLOOR_TOP, FLOOR_BOTTOM = (30, 30, 35), (12, 12, 15)
FONT_BOLD = r"C:\Windows\Fonts\segoeuib.ttf"
FONT = r"C:\Windows\Fonts\segoeui.ttf"


def gradient(w, h):
    img = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = y / max(1, h - 1)
        d.line([(0, y), (w, y)], fill=tuple(round(FLOOR_TOP[i] + (FLOOR_BOTTOM[i] - FLOOR_TOP[i]) * t) for i in range(3)))
    return img


def mark(size):
    """The monogram alone (no tile), scaled to `size` px, on a transparent ground."""
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    monogram(img)
    box = img.getbbox()
    return img.crop(box).resize((size, round(size * (box[3] - box[1]) / (box[2] - box[0]))), Image.LANCZOS)


def header():
    img = gradient(150, 57)
    m = mark(26)
    img.paste(m, (10, (57 - m.height) // 2), m)
    d = ImageDraw.Draw(img)
    font = ImageFont.truetype(FONT_BOLD, 14)
    d.text((42, (57 - 14) / 2 - 3), "CreativeStudio", font=font, fill=(245, 245, 247))
    assert 42 + d.textlength("CreativeStudio", font=font) <= 146, "the name does not fit the header"
    return img


def sidebar():
    img = gradient(164, 314)
    d = ImageDraw.Draw(img)
    # the tile with the monogram, as the icon shows it
    icon = monogram(tile()).resize((88, 88), Image.LANCZOS)
    img.paste(icon, ((164 - 88) // 2, 48), icon)
    name = ImageFont.truetype(FONT_BOLD, 18)
    sub = ImageFont.truetype(FONT, 11)
    for text, font, y, fill in (("CreativeStudio", name, 156, (245, 245, 247)), ("Video ad studio", sub, 182, (161, 161, 166))):
        w = d.textlength(text, font=font)
        d.text(((164 - w) / 2, y), text, font=font, fill=fill)
    d.ellipse((82 - 3, 232 - 3, 82 + 3, 232 + 3), fill=DOT)
    return img


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    header().save(OUT / "header.bmp")
    sidebar().save(OUT / "sidebar.bmp")
    for name in ("header.bmp", "sidebar.bmp"):
        with Image.open(OUT / name) as im:
            print(OUT / name, im.size, im.mode)
    _ = (GLYPH, DOT_AT, DOT_R, K)      # the icon's constants, kept importable for later art
