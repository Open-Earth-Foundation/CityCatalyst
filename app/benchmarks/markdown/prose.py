"""Generate the narrative pages from field-notes.md in their logical reading order."""

import math
import re
from pathlib import Path

from reportlab.pdfbase import pdfmetrics

INK = "#142e40"
TEAL = "#00675B"
RUST = "#973e23"
H = 792


def plain(block):
    return " ".join(re.sub(r"(?m)^(?:#+ |> |- )", "", block.replace("*", "")).split())


def append_stories(pages):
    for p in pages:
        p["footer"] = p["footer"].replace("of 30", "of 42")
    source = Path(__file__).with_name("field-notes.md").read_text().strip()
    # Use one emphasis marker for both PDF layout and the canonical Markdown.
    source = re.sub(r"(?<!\w)_([^_\n]+)_(?!\w)", r"*\1*", source)
    for n, story in enumerate(source.split("\n\n---\n\n"), 31):
        layout = (
            "plain"
            if n <= 32
            else "float"
            if n <= 36
            else "round"
            if n <= 38
            else "columns"
            if n <= 40
            else "triptych"
        )
        pages.append(
            {
                "section": "Field notes",
                "layout": layout,
                "number": n,
                "story": story.split("\n\n"),
                "header": "HARBORFIELD   /   FIELD NOTES",
                "footer": f"Synthetic climate report   /   2025     •     {n:02} of 42",
            }
        )
    assert len(pages) == 42


def illustration(c, n, x, top, r):
    """An original waterfront vignette in a rectangular or circular frame."""
    c.saveState()
    c.translate(x, H - top - 2 * r)
    c.scale(r / 100, r / 100)
    frame = c.beginPath()
    if n >= 37:
        frame.circle(100, 100, 100)
    else:
        frame.roundRect(0, 0, 200, 200, 8)
    c.clipPath(frame, stroke=0, fill=0)

    def box(x, y, w, h, t):
        c.setFillColor(t)
        c.rect(x, y, w, h, stroke=0, fill=1)

    def circle(x, y, r, t):
        c.setFillColor(t)
        c.circle(x, y, r, stroke=0, fill=1)

    def polygon(t, *points):
        p = c.beginPath()
        p.moveTo(*points[0])
        for xy in points[1:]:
            p.lineTo(*xy)
        p.close()
        c.setFillColor(t)
        c.drawPath(p, stroke=0, fill=1)

    def tree(x, y, s):
        box(x - s * 0.09, y, s * 0.18, s * 1.6, INK)
        circle(x, y + s * 1.78, s, "#247360")
        circle(x - s * 0.28, y + s * 2, s * 0.69, "#8cb554")
        circle(x + s * 0.36, y + s * 1.48, s * 0.52, "#35806a")

    box(0, 0, 200, 200, "#d1e8e4")
    circle(54 if n % 2 else 148, 155, 28, "#f6bb56")
    for a, b in [(18, 174), (112, 131), (138, 141)]:
        box(a, b, 37, 2, "#f9f4e3")
    circle(22, 4, 124, "#88b6ae")
    circle(168, 4, 105, "#4e9588")
    box(0, 0, 200, 76, "#4294a3")
    for j in range(13):
        box((j * 37) % 175, 7 + j * 5, 10 + j % 4 * 6, 1, "#a6d9cd")
    for i in range(4):
        a = i * 50 - 6
        y = 83 + ((i + n) % 3) * 7
        box(a, 72, 48, y - 54, "#ffdda0" if i % 2 else "#fff2ce")
        polygon(
            "#b24f38" if n != 34 else "#275977",
            (a - 3, y + 18),
            (a + 22, y + 34),
            (a + 51, y + 18),
        )
        for dx in (7, 21, 35):
            box(a + dx, 81, 6, 12, INK)
    if n in [34, 38]:
        polygon(INK, (40, 47), (155, 47), (138, 29), (60, 29))
        box(66, 47, 63, 18, "#fff4d9")
        box(63, 65, 68, 4, TEAL)
        for j in range(5):
            box(72 + 11 * j, 52, 7, 9, INK)
        box(97, 69, 2, 21, INK)
        polygon("#ef6848", (99, 90), (116, 84), (99, 80))
        tree(16, 54, 30)
        tree(187, 62, 22)
    if n == 33:
        for i in range(8):
            box(8 + i * 26, 53, 2, 15, INK)
        for y in (54, 67):
            box(0, y, 200, 3, INK)
        for i in [31, 83, 135, 187]:
            box(i, 24, 5, 30, INK)
        tree(0, 58, 32)
        tree(184, 71, 26)
    if n == 35:
        box(24, 0, 150, 87, "#f7d29d")
        for j in range(5):
            box(31 + 29 * j, 24, 20, 45, INK)
        polygon(RUST, (9, 84), (66, 130), (140, 130), (189, 84))
        for j in range(11):
            box(18 + 16 * j, 65, 6, 23, "#d8884c")
        tree(190, 6, 41)
    if n == 36:
        for i in range(5):
            box(i * 23, 60 - 11 * i, 200, 12, "#f7be78")
            box(i * 23, 72 - 11 * i, 200, 5, TEAL)
            if i < 4:
                tree(i * 23 + 10, 76 - 11 * i, 10 + i)
    if n == 37:
        circle(100, -206, 276, "#a4bf69")
        box(95, 0, 15, 74, "#fae3af")
        tree(95, 31, 53)
        for j in range(12):
            circle(
                95 + 36 * math.cos(j * 2.35), 123 + 31 * math.sin(j * 3), 3, "#f1cb60"
            )
    c.restoreState()


def draw_story(c, p):
    n = p["number"]
    layout = p["layout"]
    parts = p["story"]
    accent = TEAL if n % 2 else RUST

    def box(x, y, w, h, t):
        c.setFillColor(t)
        c.rect(x, H - y - h, w, h, stroke=0, fill=1)

    def line(x, y, s, font, size, ink=INK):
        assert x + pdfmetrics.stringWidth(s, font, size) <= 577, (n, s)
        c.setFillColor(ink)
        c.setFont(font, size)
        c.drawString(x, H - y, s)

    def flow(text, x, y, w, size=13, leading=19, wrap=False):
        font = "Regular"

        def region(y):
            if not wrap or y > float_top + 2 * radius + 13:
                return x, w
            extent = 2 * radius + 18
            if layout == "round":
                dy = max(0, abs(y - 4 - float_top - radius) - 8)
                extent = radius + math.sqrt(max(0, radius**2 - dy**2)) + 16
            return (x + extent if n % 2 == 0 else x), w - extent

        start, width = region(y)
        offset = start
        for word in text.split():
            if word.startswith("*"):
                font = "Bold" if word.startswith("**") else "Italic"
            part = word.replace("*", "")
            length = pdfmetrics.stringWidth(part, font, size)
            if offset + length > start + width:
                y += leading
                start, width = region(y)
                offset = start
            assert length <= width, (word, n)
            line(offset, y, part, font, size)
            offset += length + pdfmetrics.stringWidth(" ", font, size)
            if "*" in word.lstrip("*"):
                font = "Regular"
        return y + leading + 7

    def block(s, x, y, w):
        if s.startswith("## "):
            line(x, y + 3, plain(s), "Heavy", 14, accent)
            return y + 24
        if s.startswith("> "):
            box(x, y - 11, 3, 18, accent)
            return flow(plain(s), x + 14, y + 2, w - 14, 12.5, 17) + 4
        if s.startswith("- "):
            for item in s.splitlines():
                box(x + 3, y - 7, 5, 5, accent)
                y = flow(plain(item), x + 18, y, w - 18, 12, 16) - 3
            return y + 3
        return flow(s, x, y, w, 12 if w < 300 else 13, 18 if w < 300 else 19)

    box(36, 29, 17, 10, accent)
    line(61, 38, p["header"], "Bold", 9, accent)
    line(36, 81, plain(parts[0]), "Heavy", 27)
    box(36, 97, 540, 1, accent)
    y = 124
    if layout in ["float", "round"]:
        float_top = 110
        radius = 104
        illustration(c, n, 36 if n % 2 == 0 else 576 - radius * 2, float_top, radius)
        for s in parts[1:4]:
            y = flow(s, 36, y, 540, wrap=True)
        assert y >= float_top + 2 * radius, (n, y)
        line(36, y + 3, plain(parts[4]), "Italic", 10, accent)
        y += 33
        for s in parts[5:-1]:
            y = block(s, 36, y, 540)
    elif layout in ["columns", "triptych"]:
        count = 2 if layout == "columns" else 3
        cols = [i for i, s in enumerate(parts) if s.startswith("## ")]
        assert len(cols) == count + 1
        width = 558 / count - 18
        ends = []
        for j in range(count):
            x = 36 + j * (width + 18)
            y = 124
            for s in parts[cols[j] : cols[j + 1]]:
                y = block(s, x, y, width)
            ends.append(y)
        y = max(ends) + 14
        for j in range(1, count):
            box(36 + j * (width + 18) - 9, 113, 0.65, y - 127, "#cedbd9")
        box(36, y - 14, 540, 1, "#b8cbd0")
        for s in parts[cols[-1] : -1]:
            y = block(s, 36, y + 5, 540)
    else:
        for s in parts[1:-1]:
            if s.startswith(("> ", "- ", "## ")):
                y = block(s, 60, y + 5, 492)
            else:
                y = flow(s, 60, y, 492, 13, 19)
    assert y < 704, (n, y)
    box(36, 688, 540, 30, "#eff5f5")
    line(46, 707, parts[-1], "Regular", 10)
    box(36, 730, 540, 1, "#bbccd6")
    line(36, 751, p["footer"], "Bold", 9, accent)
    c.showPage()
