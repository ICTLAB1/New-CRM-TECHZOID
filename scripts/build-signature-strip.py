#!/usr/bin/env python3
"""
Compose public/brand/email-signature.png — the partner strip at the foot of
every email the CRM sends.

── WHAT THIS DOES AND DOES NOT DO ───────────────────────────────────────

It PLACES artwork. It trims the white margin off each supplied file, scales
it, and lays the results out in rows on a white canvas.

It does not draw anything. Every mark in the output came out of a file the
company was given by the company that owns the mark. That is the rule in
public/brand/README.md and it is the whole reason this is a layout script
and not a drawing one: a redrawn partner badge is a misrepresentation on
every email the company sends.

So: to change which marks appear, change ROW_ONE / ROW_TWO below to point at
files somebody supplied. Never at something generated.

── WHY TWO ROWS ─────────────────────────────────────────────────────────

They say different things. The top row is the partner and certification
badges — claims about a relationship, which is why those files carry words
like "Certified Reseller". The bottom row is the wordmarks of the vendors
whose products the company sells, which claims nothing beyond "we supply
this". Mixed into one row they read as eight equal partnership claims,
which is more than has been granted.

Usage:  python3 scripts/build-signature-strip.py <logo-dir>
"""

import sys
from collections import Counter
from pathlib import Path
from PIL import Image, ImageChops

CANVAS_W = 1200
GAP = 54          # between logos in a row
ROW_GAP = 46      # between the two rows
MARGIN_Y = 26     # above the first row and below the last
SIDE = 40         # left/right breathing room

# (filename, target height in px, max width in px)
#
# Heights are per-logo on purpose. Normalising everything to one height makes
# a tall round mark tower over a long thin wordmark, because the eye reads
# area and not height. These numbers were set by looking at the result.
ROW_TWO = [
    ("logo.png",                 41, 290),   # Sophos
    ("SonicWall_2016_Logo.png",  44, 300),
    ("hpe-logo-C_b6xjXt.png",    68, 200),
    ("Corel-Logo.wine.png",      66, 240),
    ("seqrite.png",              58, 250),
]


def ring_mode(img: Image.Image):
    """The commonest colour around a ring set in from the image edge.

    Set in, because a supplied file often carries a thin border of whatever
    the exporter used — on the Sophos file, one white pixel around a pale
    blue card. Sampling the ring rather than a single pixel also survives a
    stray speck in a corner.
    """
    w, h = img.size
    inset = max(1, round(0.015 * min(w, h)))
    if w - 2 * inset < 2 or h - 2 * inset < 2:
        return img.getpixel((0, 0))
    e = img.crop((inset, inset, w - inset, h - inset))
    ew, eh = e.size
    px = e.load()
    samples = (
        [px[x, 0] for x in range(ew)] + [px[x, eh - 1] for x in range(ew)]
        + [px[0, y] for y in range(eh)] + [px[ew - 1, y] for y in range(eh)]
    )
    return Counter(samples).most_common(1)[0][0]


def load_flat(path: Path) -> Image.Image:
    """Open, composite onto white, and trim the white margin away.

    FLATTENED ONTO WHITE, NOT LEFT TRANSPARENT. A transparent logo looks
    right in a white email and vanishes in a dark-mode client, where a grey
    or black wordmark sits on near-black. README.md says the same thing
    about the file this produces.
    """
    img = Image.open(path)
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        flat = Image.new("RGB", img.size, "white")
        flat.paste(img, mask=img.split()[-1])
        img = flat
    else:
        img = img.convert("RGB")

    # TRIM AGAINST THE GROUND COLOUR, NOT AGAINST WHITE. This used to test
    # for "not near-white", which is right for a logo on a white ground and
    # wrong for one supplied on a tinted card: the Sophos file sits on pale
    # blue, so a white test found content at every edge, kept the whole card,
    # and the mark came out boxed and half the size of the others once the
    # box had been scaled to the row height.
    #
    # AND THE GROUND IS NOT THE CORNER PIXEL. That was the next attempt, and
    # it failed on the same file: it carries a one-pixel white edge around
    # the pale blue, so pixel (0, 0) is white, every blue pixel read as
    # content, and nothing was trimmed. The ground is the commonest colour
    # along a ring set in from the edge, which skips a border like that one
    # and still reads as background for a mark sitting in open space.
    ground = ring_mode(img)
    diff = ImageChops.difference(img, Image.new("RGB", img.size, ground))
    mask = diff.convert("L").point(lambda v: 255 if v > 20 else 0)
    box = mask.getbbox()
    if not box:
        return img

    # A logo drawn right up to its own edge has no margin to trim, and its
    # corner pixel is part of the mark — in which case this would crop away
    # everything that shares that colour. Keep the file whole instead.
    w, h = img.size
    if (box[2] - box[0]) * (box[3] - box[1]) < 0.02 * w * h:
        return img
    return img.crop(box)


def scaled(path: Path, target_h: int, max_w: int) -> Image.Image:
    img = load_flat(path)
    w, h = img.size
    scale = target_h / h
    if w * scale > max_w:
        scale = max_w / w
    return img.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)


def row(images, width):
    """Lay images out in a horizontal band, evenly spaced, centred.

    SCALES THE BAND DOWN TO FIT. The heights in ROW_TWO are what each mark
    wants to be, not a promise that five of them fit side by side; raising
    them pushed the natural width past the canvas, and centring a band wider
    than what it is pasted into clips BOTH ends. That shipped as a strip with
    the S missing off SOPHOS and the E off SEQRITE — the one failure mode
    worth engineering against here, because a clipped trademark is worse
    than a small one.
    """
    total = sum(i.width for i in images) + GAP * (len(images) - 1)
    height = max(i.height for i in images)
    band = Image.new("RGB", (max(total, width), height), "white")
    x = max(0, (width - total) // 2)
    for img in images:
        band.paste(img, (x, (height - img.height) // 2))
        x += img.width + GAP

    if band.width > width:
        band = band.resize(
            (width, max(1, round(band.height * width / band.width))), Image.LANCZOS
        )
    return band


def main():
    src = Path(sys.argv[1])
    out = Path(__file__).resolve().parent.parent / "public" / "brand" / "email-signature.png"

    # ROW ONE is the Microsoft, Adobe and Cisco badge band — the artwork that
    # was supplied and committed before this script existed, kept as its own
    # file so the badges that have been going out for months do not shift.
    #
    # IT IS A SEPARATE FILE FROM THE OUTPUT ON PURPOSE. This read used to be
    # of email-signature.png, which is what this script writes: running it
    # twice would have stacked the finished two-row strip on top of itself,
    # and three times again, each run quietly taller than the last.
    existing = load_flat(out.with_name("partner-badges.png"))
    inner = CANVAS_W - SIDE * 2
    one = existing.resize(
        (inner, max(1, round(existing.height * inner / existing.width))), Image.LANCZOS
    )

    two = row([scaled(src / n, h, w) for n, h, w in ROW_TWO], inner)

    height = MARGIN_Y * 2 + one.height + ROW_GAP + two.height
    canvas = Image.new("RGB", (CANVAS_W, height), "white")
    canvas.paste(one, (SIDE, MARGIN_Y))
    canvas.paste(two, (SIDE, MARGIN_Y + one.height + ROW_GAP))

    canvas.save(out, "PNG", optimize=True)
    kb = out.stat().st_size / 1024
    print(f"{out}  {canvas.width}x{canvas.height}  {kb:.0f} KB")
    # README.md asks for under about 200 KB: every email carries this file.
    if kb > 200:
        print("WARNING: over the 200 KB the README asks for", file=sys.stderr)


if __name__ == "__main__":
    main()
