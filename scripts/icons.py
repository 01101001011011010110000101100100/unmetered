"""Builds every extension icon from one master image per app.

    python -I scripts/icons.py                      # regenerate from masters
    python -I scripts/icons.py focus=path/to/art.webp  # import new artwork

Importing crops the rounded tile out of a square render on a solid
background, gives it a clean anti-aliased transparent edge and saves the
512 px master to apps/<app>/assets/icon.png. Generating writes:

  apps/<app>/public/icon/{16,32,48}.png  full-bleed, lightly sharpened
  apps/<app>/public/icon/128.png         96 px art + 16 px clear margin
                                         (Chrome Web Store guideline)
  site/assets/<app>.webp                 128 px, for the landing page

PNGs are palette-quantised when that stays visually identical, otherwise
kept as optimised RGBA. Needs Pillow (pip install pillow); it is a
maintainer tool and not part of any extension bundle.
"""

import io
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
APPS = ["tables", "inspect", "pdf", "focus"]
MASTER = 512
# Tile geometry measured on the 1254 px source renders: a rounded square
# from (28, 26) to (1221, 1224) with a 294 px corner radius.
RADIUS_RATIO = 294 / 1194


def find_tile(img: Image.Image) -> tuple[int, int, int, int]:
    """Bounding box of the tile: pixels clearly brighter than the backdrop."""
    gray = img.convert("L")
    w, h = gray.size
    bg = gray.getpixel((2, 2))
    mask = gray.point(lambda v: 255 if abs(v - bg) > 8 else 0)
    # Measure on the centre row/column so the rounded corners don't matter.
    row = [mask.getpixel((x, h // 2)) for x in range(w)]
    col = [mask.getpixel((w // 2, y)) for y in range(h)]
    left, right = row.index(255), w - 1 - row[::-1].index(255)
    top, bottom = col.index(255), h - 1 - col[::-1].index(255)
    return left, top, right + 1, bottom + 1


def rounded_mask(size: int, inset: float = 0.0) -> Image.Image:
    """Anti-aliased rounded-square alpha mask (drawn at 4x, then reduced)."""
    s = 4
    big = Image.new("L", (size * s, size * s), 0)
    pad = inset * s
    r = RADIUS_RATIO * (size * s - 2 * pad)
    ImageDraw.Draw(big).rounded_rectangle(
        (pad, pad, size * s - 1 - pad, size * s - 1 - pad), radius=r, fill=255
    )
    return big.resize((size, size), Image.Resampling.LANCZOS)


def import_master(app: str, src: Path) -> None:
    img = Image.open(src).convert("RGB")
    l, t, r, b = find_tile(img)
    side = max(r - l, b - t)
    cx, cy = (l + r) / 2, (t + b) / 2
    box = tuple(round(v) for v in (cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2))
    tile = img.crop(box).resize((MASTER, MASTER), Image.Resampling.LANCZOS)
    # Inset the mask by ~1.5 px so the dark backdrop never fringes the edge.
    tile.putalpha(rounded_mask(MASTER, inset=1.5))
    out = ROOT / "apps" / app / "assets" / "icon.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    save_png(tile, out)
    print(f"master  {out.relative_to(ROOT)}  from {src.name} tile {box}")


def downscale(img: Image.Image, size: int) -> Image.Image:
    # Premultiply so transparent pixels don't bleed dark colour into edges.
    out = img.convert("RGBa").resize((size, size), Image.Resampling.LANCZOS).convert("RGBA")
    if size <= 48:
        amount = {16: 80, 32: 60, 48: 45}[size]
        rgb = out.convert("RGB").filter(ImageFilter.UnsharpMask(radius=0.6, percent=amount, threshold=1))
        rgb.putalpha(out.getchannel("A"))
        out = rgb
    return out


def save_png(img: Image.Image, path: Path) -> None:
    """Smallest of: palette PNG (if visually lossless) and optimised RGBA."""
    path.parent.mkdir(parents=True, exist_ok=True)
    candidates = []
    rgba = io.BytesIO()
    img.save(rgba, "PNG", optimize=True)
    candidates.append(rgba.getvalue())

    pal = img.quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
    back = pal.convert("RGBA")
    diff = ImageChops.difference(back, img)
    worst = max(hi for _, hi in diff.getextrema())
    if worst <= 12:  # no channel off by more than ~5%
        buf = io.BytesIO()
        pal.save(buf, "PNG", optimize=True)
        candidates.append(buf.getvalue())
    path.write_bytes(min(candidates, key=len))


def generate(app: str) -> None:
    master_path = ROOT / "apps" / app / "assets" / "icon.png"
    if not master_path.exists():
        print(f"skip    {app}: no assets/icon.png master")
        return
    master = Image.open(master_path).convert("RGBA")
    icon_dir = ROOT / "apps" / app / "public" / "icon"
    for size in (16, 32, 48):
        save_png(downscale(master, size), icon_dir / f"{size}.png")
    store = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
    store.alpha_composite(downscale(master, 96), (16, 16))
    save_png(store, icon_dir / "128.png")
    web = ROOT / "site" / "assets" / f"{app}.webp"
    downscale(master, 128).save(web, "WEBP", quality=90, method=6, alpha_quality=100)
    sizes = ", ".join(
        f"{p.name} {p.stat().st_size} B"
        for p in [*(icon_dir / f"{s}.png" for s in (16, 32, 48, 128)), web]
    )
    print(f"{app:8}{sizes}")


def main(args: list[str]) -> None:
    for arg in args:
        app, _, src = arg.partition("=")
        if app not in APPS or not src:
            sys.exit(f"expected <app>=<image>, app one of {APPS}: {arg}")
        import_master(app, Path(src))
    for app in APPS:
        generate(app)


if __name__ == "__main__":
    main(sys.argv[1:])
