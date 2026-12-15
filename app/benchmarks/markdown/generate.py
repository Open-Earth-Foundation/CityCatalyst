"""One ordered source for a digital PDF and two scans, canonical Markdown and independent scoring data."""

import json
import sys
from hashlib import sha256
from io import BytesIO
from pathlib import Path

import pypdfium2 as pdfium
from PIL import Image, ImageFilter
from reportlab.lib.utils import ImageReader, simpleSplit
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

SECTIONS = [
    (
        "Community inventory",
        "#00695E",
        [
            ("Homes and apartments", "residential boilers", "Gas cooperative", "I.1"),
            ("Commercial buildings", "office heat pumps", "Property board", "I.2"),
            ("Industrial heat", "ceramic kilns", "Industry office", "I.3"),
            (
                "Local energy production",
                "district heating plants",
                "Energy authority",
                "I.4",
            ),
            ("Agricultural facilities", "greenhouse heaters", "Farm council", "I.5"),
            ("Road transport", "diesel buses", "Bus cooperative", "II.1"),
            ("Rail networks", "commuter trains", "Rail authority", "II.2"),
            ("Port and ferry routes", "harbor ferries", "Port office", "II.3"),
            ("Solid waste disposal", "landfill cells", "Waste authority", "III.1"),
            ("Wastewater treatment", "aeration basins", "Water utility", "III.4"),
        ],
    ),
    (
        "Concept notes",
        "#394A91",
        [
            ("Cool streets", "shade trees", "Parks division", "trees"),
            ("School retrofits", "insulated classrooms", "Education board", "rooms"),
            ("Market roof renewal", "solar panels", "Market trust", "kW"),
            ("Access to transit", "covered bus stops", "Mobility office", "stops"),
            ("Heat relief network", "public cooling rooms", "Health office", "rooms"),
            ("Safe walking routes", "raised crossings", "Street design team", "sites"),
            ("Affordable housing", "rental homes", "Housing trust", "homes"),
            ("Neighborhood composting", "compost hubs", "Sanitation office", "hubs"),
            ("Community energy", "shared batteries", "Energy cooperative", "kWh"),
            ("Water reuse", "rainwater tanks", "Water utility", "tanks"),
        ],
    ),
    (
        "Adaptation register",
        "#934324",
        [
            ("Coastal flood warning", "tide gauges", "Port office", "gauges"),
            ("Estuary restoration", "salt marsh plots", "Estuary trust", "plots"),
            ("Urban heat islands", "street sensors", "Climate office", "sensors"),
            ("Drought response", "observation wells", "Water utility", "wells"),
            ("Slope stability", "hillside markers", "Geology office", "markers"),
            ("Emergency access", "evacuation routes", "Rescue service", "routes"),
            ("Food supply resilience", "cold stores", "Market trust", "stores"),
            ("Drainage capacity", "storm drains", "Public works", "drains"),
            ("Clinic continuity", "backup generators", "Health office", "units"),
            ("Riverbank recovery", "riparian plots", "Watershed council", "plots"),
        ],
    ),
]
DISTRICTS = [
    "Old Quay",
    "North Park",
    "East Hill",
    "Bay View",
    "Linden",
    "West End",
    "São Bento",
    "Mill Creek",
    "New Town",
    "Île Verte",
    "South Pier",
    "Uptown",
]
WIDTH, HEIGHT = 612, 792
DARK = "#152D43"


def page_source(n):
    section, i = divmod(n - 1, 10)
    label, color, topics = SECTIONS[section]
    title, item, owner, code = topics[i]
    site = DISTRICTS[(n * 5) % 12]
    if section == 0:
        columns = [
            (
                "Boundary",
                f"The {owner} ledger covers {item} inside Harborfield. Exclude transfers to nearby towns and keep each district in its original reporting boundary.",
            ),
            (
                "Source checks",
                f"Inspectors revisited {site} on {10 + i} May. Their readings replace estimates from the winter survey. Retain the decimal places in the signed return.",
            ),
            (
                "Accounting",
                f"Use the 2025 community column for {code}. Scope 1 includes direct releases. Keep a blank where the supplier has yet to confirm a reading.",
            ),
        ]
        caption = (
            f"Community emissions by district   /   {code}   /   Scope 1   /   t CO2e"
        )
        headers = ["District", "2022", "2023", "2024", "2025", "Change", "Flag"]
    elif section == 1:
        columns = [
            (
                "Purpose",
                f"Residents in {site} proposed {item} at the April assembly. The first grant covers design work and a public review of the proposed locations.",
            ),
            (
                "Delivery",
                f"{owner} will manage the pilot through June {2027 + i % 3}. Release the next payment only after an accessibility audit with neighborhood volunteers.",
            ),
            (
                "Safeguards",
                f"Reserve {15 + i}% of the equipment budget for smaller sites. Publish the minutes in English and French before the second funding round opens.",
            ),
        ]
        caption = f"Delivery budget   /   USD thousands   /   Output in {code}"
        headers = ["District", "Design", "Works", "Grant", "Gap", "Output", "Phase"]
    else:
        columns = [
            (
                "Exposure",
                f"The spring survey in {site} recorded {item} near homes and public buildings. Field teams returned after heavy rain to check the original register.",
            ),
            (
                "Response",
                f"{owner} will revisit the sites every {3 + i} weeks. A supervisor must confirm each alert before the duty office closes the incident record.",
            ),
            (
                "Monitoring",
                f"The next review is due on {12 + i} August 2027. Record a zero only after a completed inspection. An empty field indicates a pending visit.",
            ),
        ]
        caption = f"Inspection register   /   Coverage in {code}"
        headers = ["District", "Listed", "Visited", "Open", "Closed", "Rate", "Risk"]
    if n % 2 == 0:
        columns[1] = (columns[1][0], columns[1][1] + " " + columns.pop()[1])
    wide = n % 3 == 0
    if wide:
        headers += ["Ref", "Team"]
    table = [headers]
    for j, district in enumerate(DISTRICTS):
        k = n * 31 + j * 19
        if not section:
            vals = [
                ((k * 127 + q * (k % 37 - 17) * 173 + q * q * 31) % 239500) / 100
                for q in range(4)
            ]
            delta = vals[-1] - vals[-2]
            row = [f"{v:,.2f}" for v in vals] + [
                f"{delta:+,.2f}",
                ["A", "B", "C"][k % 3],
            ]
            if j == 3:
                row[0] = "NE"
            if j == 9:
                row[1] = ""
        elif section == 1:
            design, works, grant = k % 73, k % 340 + 17, k % 96
            row = [
                str(design),
                str(works),
                str(grant),
                str(works + design - grant),
                str(k % 62 + 2),
                ["Plan", "Bid", "Build"][k % 3],
            ]
            if j == 5:
                row[4] = ""
        else:
            listed, visited = k % 81 + 12, k % 81 + 8
            row = [
                str(listed),
                str(visited),
                str(visited % 7),
                str(visited - visited % 7),
                f"{visited / listed:.1%}",
                ["Low", "High", "Med"][k % 3],
            ]
        if wide:
            row += [f"{n:02}-{j + 1:02}", ["City", "Ward"][k % 2]]
        table.append([district, *row])
    second = [["File", "Lead", "Review date", "Sample", "Variance", "Status"]]
    for j in range(5):
        second.append(
            [
                f"HF-{n:02}.{j + 1}",
                owner if j % 2 == 0 else "Audit office",
                f"{15 + j:02} Sep {2026 + j % 2}",
                str((n * 17 + j * 9) % 201),
                ["0.00", "−0.08", "+3.10", "", "1.25"][j],
                ["Final", "Draft", "Held", "Pending", "Final"][j],
            ]
        )
    return {
        "section": label,
        "color": color,
        "header": "HARBORFIELD   /   " + label.upper(),
        "title": title,
        "columns": columns,
        "caption": caption,
        "table": table,
        "subtitle": "Review log   /   Sample size and variance (%)",
        "second": second,
        "note": f"Note {n:02}   /   {owner} retains the original forms for {3 + i % 4} years. Empty cells indicate pending data.",
        "footer": f"Synthetic climate report   /   2025     •     {n:02} of 30",
    }


def visible_text(p):
    if "story" in p:
        from prose import plain

        return " ".join((p["header"], *(plain(b) for b in p["story"]), p["footer"]))

    # Independent of the Markdown renderer, including cell coordinates and order.
    return " ".join(
        [
            p["header"],
            p["title"],
            *(s for pair in p["columns"] for s in pair),
            p["caption"],
            *(s for row in p["table"] for s in row),
            p["subtitle"],
            *(s for row in p["second"] for s in row),
            p["note"],
            p["footer"],
        ]
    )


def markdown_table(rows):
    return "\n".join(
        "| " + " | ".join(row) + " |"
        for row in [rows[0], ["---"] * len(rows[0]), *rows[1:]]
    )


def markdown(p):
    if "story" in p:
        return "\n\n".join((p["header"], *p["story"], p["footer"]))

    return "\n\n".join(
        [
            p["header"],
            "# " + p["title"],
            *(f"## {h}\n\n{body}" for h, body in p["columns"]),
            "## " + p["caption"],
            markdown_table(p["table"]),
            "## " + p["subtitle"],
            markdown_table(p["second"]),
            p["note"],
            p["footer"],
        ]
    )


def draw(c, p):
    color = p["color"]

    def rect(x, y, w, h, fill):
        c.setFillColor(fill)
        c.rect(x, HEIGHT - y - h, w, h, stroke=0, fill=1)

    def line(x, y, s, size=10, font="Regular", ink=DARK, width=540, right=False):
        assert pdfmetrics.stringWidth(s, font, size) <= width + 0.01, (s, width)
        c.setFont(font, size)
        c.setFillColor(ink)
        (c.drawRightString if right else c.drawString)(x, HEIGHT - y, s)

    def table(y, rows, widths, height, outline):
        assert sum(widths) == 540
        for r, row in enumerate(rows):
            x = 36
            if r == 0 or r % 2 == 0:
                rect(x, y, 540, height, color if not r else "#EEF3F6")
            for j, (s, w) in enumerate(zip(row, widths, strict=True)):
                if outline and j:
                    rect(x, y, 0.5, height, "#C5D2DA")
                right = j > 0 and rows[0][j] not in ("Lead", "Review date")
                line(
                    x + w - 6 if right else x + 6,
                    y + height / 2 + 3,
                    s,
                    9 if len(row) > 7 else 9.5,
                    "Bold" if not r or j == 0 else "Regular",
                    DARK if r else "#FFFFFF",
                    w - 12,
                    right,
                )
                x += w
            y += height
        rect(36, y, 540, 0.65, "#B7C7D1")

    rect(36, 29, 17, 10, color)
    line(61, 38, p["header"], 9, "Bold", color)
    line(36, 81, p["title"], 28, "Heavy")
    rect(36, 97, 540, 1, color)
    width = 558 / len(p["columns"]) - 18
    for j, (heading, body) in enumerate(p["columns"]):
        x = 36 + j * (width + 18)
        line(x, 120, heading, 11, "Heavy", color)
        for k, s in enumerate(simpleSplit(body, "Regular", 10, width)):
            assert k < 8, (s, body)
            line(x, 137 + k * 12.7, s, width=width)
    line(36, 252, p["caption"], 12, "Heavy")
    wide = len(p["table"][0]) > 7
    table(
        264,
        p["table"],
        [80, 64, 64, 64, 64, 64, 44, 48, 48] if wide else [96, 79, 79, 79, 79, 74, 54],
        19,
        wide,
    )
    line(36, 539, p["subtitle"], 12, "Heavy")
    table(551, p["second"], [80, 144, 99, 64, 76, 77], 20, True)
    line(36, 699, p["note"], 9, "Regular")
    rect(36, 730, 540, 1, "#BBCCD6")
    line(36, 751, p["footer"], 9, "Bold", color)
    c.showPage()


def generate(root, fonts, extended=False):
    root.mkdir(exist_ok=True, parents=True)
    for weight in ("Regular", "Bold", "Heavy"):
        pdfmetrics.registerFont(TTFont(weight, str(fonts / f"Lato-{weight}.ttf")))
    pages = [page_source(n) for n in range(1, 31)]
    if extended:
        from prose import append_stories, draw_story

        pdfmetrics.registerFont(TTFont("Italic", str(fonts / "Lato-Italic.ttf")))
        append_stories(pages)
    pdf = root / "digital.pdf"
    doc = Canvas(str(pdf), pagesize=(WIDTH, HEIGHT), invariant=1)
    doc.setTitle("Harborfield 2025 | Synthetic climate report")
    for p in pages:
        if "story" in p:
            draw_story(doc, p)
        else:
            draw(doc, p)
    doc.save()
    (root / "reference.json").write_text(
        json.dumps(pages, ensure_ascii=False, indent=2)
    )
    (root / "reference.md").write_text(
        "\n\n".join(
            f"<!-- page: {n} -->\n{markdown(p)}" for n, p in enumerate(pages, 1)
        )
        + "\n"
    )
    rasterize(pdf, root / "scan.pdf", pages, 144, 1, 0.75, 52)
    rasterize(pdf, root / "stress.pdf", pages, 96, 1.6, 0.9, 32)
    for name in (
        "digital.pdf",
        "scan.pdf",
        "stress.pdf",
        "reference.json",
        "reference.md",
    ):
        data = (root / name).read_bytes()
        print(name, len(data), sha256(data).hexdigest())


def rasterize(pdf, target, pages, dpi, tilt, blur, quality):
    scan = Canvas(str(target), pagesize=(WIDTH, HEIGHT), invariant=1)
    scan.setTitle("Harborfield 2025 | Simulated scan")
    with pdfium.PdfDocument(pdf) as original:
        assert len(original) == len(pages)
        for i, page in enumerate(original):
            actual = page.get_textpage().get_text_bounded()
            assert "".join(actual.split()) == "".join(visible_text(pages[i]).split()), i
            image = page.render(scale=dpi / 72, grayscale=True).to_pil()
            image = image.rotate(
                [0.65, -0.9, 0.4, -0.55, 0.8][i % 5] * tilt,
                Image.Resampling.BICUBIC,
                fillcolor=255,
            )
            image = image.filter(ImageFilter.GaussianBlur(blur)).point(
                lambda v: 19 + v * 0.9
            )
            stream = BytesIO()
            image.save(stream, format="JPEG", quality=quality)
            scan.drawImage(ImageReader(stream), 0, 0, width=WIDTH, height=HEIGHT)
            scan.showPage()
    scan.save()
    with pdfium.PdfDocument(target) as raster:
        assert len(raster) == len(pages) and all(
            not p.get_textpage().count_chars() for p in raster
        )


if __name__ == "__main__":
    generate(
        Path(sys.argv[1]),
        Path(sys.argv[2])
        if len(sys.argv) > 2 and not sys.argv[2].startswith("--")
        else Path("/usr/share/fonts/truetype/lato"),
        extended="--extended" in sys.argv,
    )
