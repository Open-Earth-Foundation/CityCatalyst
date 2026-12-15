"""Offline evaluation only. Never import this into the application or provider runner."""

import csv
import itertools
import json
import re
import sys
import unicodedata
from pathlib import Path

from bs4 import BeautifulSoup
from generate import visible_text
from markdown_it import MarkdownIt
from rapidfuzz.distance import Levenshtein

MARKDOWN = MarkdownIt("commonmark").enable("table")
NUMBER = re.compile(r"[+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?")
MODES = ("shared", "david", "ghgi", "full")


def clean(s):
    return " ".join(unicodedata.normalize("NFC", s).split())


def render(markdown):
    soup = BeautifulSoup(MARKDOWN.render(markdown), "html.parser")
    tables = [
        [
            [clean(cell.get_text(" ")) for cell in row.find_all(["th", "td"])]
            for row in table.find_all("tr")
        ]
        for table in soup.find_all("table")
    ]
    return (
        clean(soup.get_text(" ")),
        tables,
        {clean(h.get_text(" ")) for h in soup.find_all(re.compile(r"^h[1-6]$"))},
    )


def cells(tables):
    return {
        (i, j, k): clean(value)
        for i, t in enumerate(tables, 1)
        for j, row in enumerate(t, 1)
        for k, value in enumerate(row, 1)
    }


def measure(page, md):
    expected = clean(visible_text(page))
    text, tables, roles = render(md)
    expected_headings = [
        page["title"],
        *(h for h, _ in page["columns"]),
        page["caption"],
        page["subtitle"],
    ]
    truth = [page["table"], page["second"]]
    reference = cells(truth)
    actual = cells(tables)
    matches = reference.items() & actual.items()
    numeric = {k for k, val in reference.items() if k[1] > 1 and NUMBER.fullmatch(val)}
    headings = [text.find(h) for h, _ in page["columns"]]
    # Keep minus substitutions visible, even when numeric values agree.
    changes = []
    for pos in sorted(reference.keys() | actual.keys()):
        wanted, got = reference.get(pos), actual.get(pos)
        if wanted != got:
            changes.append(
                {
                    "table": pos[0],
                    "row": pos[1],
                    "column": pos[2],
                    "expected": wanted,
                    "actual": got,
                }
            )
    return {
        "chars": len(expected),
        "edits": Levenshtein.distance(expected, text),
        "cells": len(reference),
        "returned": len(actual),
        "correct": len(matches),
        "tables": len(truth),
        "found": len(tables),
        "exact": sum(a == b for a, b in zip(truth, tables)),
        "numeric": len(numeric),
        "numbers": sum(actual.get(k) == reference[k] for k in numeric),
        "minus_only": sum(
            actual.get(k) != reference[k]
            and actual.get(k, "").replace("−", "-") == reference[k].replace("−", "-")
            for k in numeric
        ),
        "headings": len(expected_headings),
        "as_heading": sum(clean(h) in roles for h in expected_headings),
        "columns": len(headings),
        "paragraphs": sum(clean(body) in text for _, body in page["columns"]),
        "notes": int(clean(page["note"]) in text),
        "ordered": int(
            headings[0] >= 0 and all(a < b for a, b in itertools.pairwise(headings))
        ),
        "perfect": int(text == expected and tables == truth),
    }, changes


def summarize(rows):
    counts = {
        key: sum(row[key] for row in rows)
        for key in rows[0]
        if isinstance(rows[0][key], int) and key != "page"
    }
    c = counts
    return dict(
        pages=len(rows),
        **counts,
        cer=round(100 * c["edits"] / c["chars"], 5),
        precision=round(100 * c["correct"] / c["returned"], 5) if c["returned"] else 0,
        recall=round(100 * c["correct"] / c["cells"], 5),
        f1=round(200 * c["correct"] / (c["cells"] + c["returned"]), 5),
        numeric_folded=round(100 * (c["numbers"] + c["minus_only"]) / c["numeric"], 5),
        numeric_recall=round(100 * c["numbers"] / c["numeric"], 5),
    )


def write(path, rows):
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=rows[0], lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def score(root):
    reference = json.loads((root / "reference.json").read_text())
    assert len(reference) == 30
    rows, summary, changes = [], [], []
    for name in ("digital", "scan", "stress"):
        base = root / name
        shared = json.loads((base / "shared.json").read_text())
        selected = json.loads((base / "selected.json").read_text())
        chosen = json.loads((base / "ghgi.json").read_text())
        edits = []
        for mode in MODES:
            data = json.loads((base / (mode + ".json")).read_text())
            assert len(data) == len(reference)
            per_mode = []
            for n, (p, md) in enumerate(zip(reference, data, strict=True), 1):
                if mode == "ghgi" and n not in selected:
                    assert md == shared[n - 1]
                if mode == "full" and n in selected:
                    assert md == chosen[n - 1]
                key = {"input": name, "mode": mode, "section": p["section"], "page": n}
                metrics, mismatches = measure(p, md)
                if mode == "shared":
                    edits.append(metrics["edits"])
                delta = metrics["edits"] - edits[n - 1]
                per_mode.append(
                    dict(**key, **metrics, better=int(delta < 0), worse=int(delta > 0))
                )
                changes.extend({**key, **m} for m in mismatches)
            rows.extend(per_mode)
            for section in ["All", *dict.fromkeys(p["section"] for p in reference)]:
                subset = [
                    r for r in per_mode if section == "All" or r["section"] == section
                ]
                summary.append(
                    dict(input=name, mode=mode, section=section, **summarize(subset))
                )
    write(root / "summary.csv", summary)
    write(root / "pages.csv", rows)
    (root / "cell-errors.json").write_text(
        json.dumps(changes, indent=2, ensure_ascii=False) + "\n"
    )
    for row in summary:
        if row["section"] == "All":
            print(
                *(
                    row[k]
                    for k in (
                        "input",
                        "mode",
                        "edits",
                        "cer",
                        "f1",
                        "exact",
                        "numbers",
                        "paragraphs",
                        "ordered",
                        "better",
                        "worse",
                    )
                )
            )


if __name__ == "__main__":
    score(Path(sys.argv[1]))
