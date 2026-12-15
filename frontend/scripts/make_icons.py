"""Draws the app icon (the "action page": a comic page with slanted gutters).

Run from the frontend folder:  ..\\backend\\.venv\\Scripts\\python.exe scripts\\make_icons.py
Writes public/app-icon.svg plus the PNG sizes phones and browsers ask for.
Shapes are drawn at 8x and scaled down, for smooth edges.
"""
from pathlib import Path

from PIL import Image, ImageDraw

NAVY = "#1d2433"
PAPER = "#f4efe3"
YELLOW = "#ffc83d"
OUT = Path(__file__).resolve().parent.parent / "public"

# Design on a 120x120 grid.
PAGE = (24, 22, 96, 98)  # x0, y0, x1, y1
PANELS = [
    ([(30, 28), (90, 28), (90, 48), (30, 58)], NAVY),  # wide top panel, slanted bottom
    ([(30, 63), (56, 58.7), (56, 92), (30, 92)], YELLOW),  # small panel
    ([(61, 57.8), (90, 53), (90, 92), (61, 92)], NAVY),  # tall panel
]


def svg(rounded: bool, scale: float = 1.0) -> str:
    """scale < 1 shrinks the page toward the centre (for maskable icons)."""
    t = f' transform="translate({60 * (1 - scale):g} {60 * (1 - scale):g}) scale({scale:g})"' if scale != 1 else ""
    bg = f'<rect width="120" height="120" rx="26" fill="{NAVY}"/>' if rounded else f'<rect width="120" height="120" fill="{NAVY}"/>'
    x0, y0, x1, y1 = PAGE
    shapes = "".join(f'<path d="M{" L".join(f"{x:g} {y:g}" for x, y in pts)} Z" fill="{c}"/>' for pts, c in PANELS)
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">'
        f"{bg}<g{t}>"
        f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" rx="4" fill="{PAPER}"/>'
        f"{shapes}</g></svg>\n"
    )


def png(size: int, rounded: bool, scale: float = 1.0) -> Image.Image:
    ss = 8
    big = size * ss
    k = big / 120

    def p(x: float, y: float) -> tuple[float, float]:
        return ((60 + (x - 60) * scale) * k, (60 + (y - 60) * scale) * k)

    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if rounded:
        d.rounded_rectangle((0, 0, big - 1, big - 1), radius=26 * k, fill=NAVY)
    else:
        d.rectangle((0, 0, big, big), fill=NAVY)
    x0, y0, x1, y1 = PAGE
    d.rounded_rectangle((*p(x0, y0), *p(x1, y1)), radius=4 * k * scale, fill=PAPER)
    for pts, c in PANELS:
        d.polygon([p(x, y) for x, y in pts], fill=c)
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    (OUT / "app-icon.svg").write_text(svg(rounded=True), encoding="utf-8")
    # Android / Chrome: plain icons (rounded corners, transparent outside)
    for s in (192, 512):
        png(s, rounded=True).save(OUT / f"app-icon-{s}.png")
    # Android "maskable": full-bleed background, page kept inside the safe circle
    # so a round, squircle or teardrop mask never cuts the panels.
    for s in (192, 512):
        png(s, rounded=False, scale=0.78).save(OUT / f"app-icon-maskable-{s}.png")
    # iPhone / iPad Home Screen: square, no transparency (iOS rounds the corners itself)
    png(180, rounded=False).convert("RGB").save(OUT / "apple-touch-icon.png")
    # Browser tab fallback
    png(32, rounded=True).save(OUT / "favicon-32.png")
    print("icons written to", OUT)


if __name__ == "__main__":
    main()
