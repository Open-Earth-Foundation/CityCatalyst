"""Offline Harborfield text benchmark. No provider or application access."""

import json
import re
import sys
from collections import Counter
from itertools import combinations
from pathlib import Path

from bs4 import BeautifulSoup
from generate import markdown, visible_text
from prose import plain
from rapidfuzz.distance import Levenshtein
from score import MARKDOWN, clean, measure, write

INPUTS = ("digital", "scan", "stress")
VIEWS = ("shared", "david", "terra", "luna")
ROLES = ("heading", "bold", "italic", "list", "quote")
WORD = re.compile(r"[+−-]?\d+(?:[.,:]\d+)*|[^\W\d_]+(?:[’'][^\W\d_]+)*")
# Strip only the running labels at the edges. A note above the folio is content.
HEADER = re.compile(r"^(?:[■▪]\s*)?HARBORFIELD\s*/\s*FIELD NOTES\s*", re.IGNORECASE)
FOOTER = re.compile(
    r"\s*Synthetic climate report\s*/\s*2025\s*[•·.-]?\s*\d+\s+of\s+42$", re.IGNORECASE
)


def rendered(md):
    soup = BeautifulSoup(MARKDOWN.render(md), "html.parser")
    # Keep inline punctuation adjacent to its word even across inline tags.
    for el in soup.select(
        "p,div,blockquote,h1,h2,h3,h4,h5,h6,li,br,hr,td,th,figcaption,img"
    ):
        el.insert_before(" ")
        el.insert_after(" ")
    text = clean(soup.get_text())
    roles = {
        tag: [clean(el.get_text()) for el in soup.select(css)]
        for tag, css in zip(
            ROLES,
            ("h1,h2,h3,h4,h5,h6", "strong,b", "em,i", "li", "blockquote"),
            strict=True,
        )
    }
    return text, roles


def body(text):
    return FOOTER.sub("", HEADER.sub("", text)).strip()


def words(s):
    return WORD.findall(s)


def fold(token):
    return token.replace("’", "'").replace("−", "-")


def order(blocks, actual):
    # Match the first five words only if unique in the rendered page.
    found = []
    for block in blocks:
        lead = words(block)[:5]
        indices = [i for i in range(len(actual)) if actual[i : i + len(lead)] == lead]
        if len(indices) == 1:
            found.append(indices[0])
    return len(found), sum(a > b for a, b in combinations(found, 2))


def score_story(page, md):
    source = page["story"]
    blocks = [plain(s) for part in source for s in part.splitlines()]
    reference = clean(" ".join(blocks))
    full = clean(visible_text(page))
    _, expected = rendered(markdown(page))
    text, roles = rendered(md)
    observed = body(text)
    a, b = words(reference), words(observed)
    # Exploratory diagnostics distinguish typography and reordered words from lost content.
    norm_a, norm_b = [fold(x) for x in a], [fold(x) for x in b]
    changes = Levenshtein.editops(a, b)
    counts = Counter(op.tag for op in changes)
    positions, inversions = order(blocks, b)
    missing = [s for s in blocks if s not in observed]
    missing_roles = {
        k: [s for s in expected[k] if not any(s in match for match in roles[k])]
        for k in ROLES
    }
    row = {
        "words": len(a),
        "word_errors": len(changes),
        "folded_edits": Levenshtein.distance(norm_a, norm_b),
        "words_absent": (Counter(norm_a) - Counter(norm_b)).total(),
        "words_added": (Counter(norm_b) - Counter(norm_a)).total(),
        "deletions": counts["delete"],
        "insertions": counts["insert"],
        "substitutions": counts["replace"],
        "word_error_pages": int(bool(changes)),
        "chars": len(reference),
        "char_edits": Levenshtein.distance(reference, observed),
        "full_char_edits": Levenshtein.distance(full, text),
        "blocks": len(blocks),
        "inexact_blocks": len(missing),
        "identified": positions,
        "inversions": inversions,
        "note_missing": int(blocks[-1] not in observed),
        "roles": sum(map(len, expected.values())),
        "role_errors": sum(map(len, missing_roles.values())),
    }
    for k in ROLES:
        row[k] = len(expected[k])
        row[k + "_missing"] = len(missing_roles[k])
    details = {
        "word_edits": [
            {
                "kind": op.tag,
                "reference_index": op.src_pos,
                "output_index": op.dest_pos,
                "expected": a[op.src_pos] if op.tag != "insert" else "",
                "actual": b[op.dest_pos] if op.tag != "delete" else "",
            }
            for op in changes
        ],
        "inexact_blocks": missing,
        "missing_roles": missing_roles,
    }
    return row, details


def score_tables(page, md):
    row, changes = measure(page, md)
    return {
        "cells": row["cells"],
        "cell_errors": len(changes),
        "tables": row["tables"],
        "inexact_tables": row["tables"] - row["exact"],
        "numeric": row["numeric"],
        "wrong_numbers": row["numeric"] - row["numbers"] - row["minus_only"],
        "minus_only": row["minus_only"],
        "note_missing": 1 - row["notes"],
    }, changes


def total(rows):
    assert rows
    grouped = {
        k: sum(r[k] for r in rows)
        for k, v in rows[0].items()
        if isinstance(v, int) and k != "page"
    }
    if "words" in grouped:
        grouped["wer_pct"] = round(100 * grouped["word_errors"] / grouped["words"], 4)
    return {"pages": len(rows), **grouped}


def score(path):
    reference = json.loads((path / "reference.json").read_text())
    assert len(reference) == 42
    articles, tables, details, summary, layout_summary, table_summary = (
        [],
        [],
        [],
        [],
        [],
        [],
    )
    for name in INPUTS:
        for mode in VIEWS:
            data = json.loads((path / name / (mode + ".json")).read_text())
            key = {"input": name, "mode": mode}
            reading, register = [], []
            for n, (p, md) in enumerate(zip(reference, data, strict=True), 1):
                here = {**key, "page": n}
                if n <= 30:
                    counts, diff = score_tables(p, md)
                    register.append({**here, **counts})
                else:
                    counts, diff = score_story(p, md)
                    reading.append({**here, "layout": p["layout"], **counts})
                details.append({**here, "differences": diff})
            articles.extend(reading)
            tables.extend(register)
            summary.append({**key, **total(reading)})
            table_summary.append({**key, **total(register)})
            for layout in dict.fromkeys(r["layout"] for r in reading):
                rows = [r for r in reading if r["layout"] == layout]
                layout_summary.append({**key, "layout": layout, **total(rows)})
    for name, rows in [
        ("text-pages", articles),
        ("table-pages", tables),
        ("text-summary", summary),
        ("table-summary", table_summary),
        ("layouts", layout_summary),
    ]:
        write(path / (name + ".csv"), rows)
    (path / "differences.json").write_text(
        json.dumps(details, indent=2, ensure_ascii=False) + "\n"
    )
    for row in summary:
        print(
            row["input"],
            row["mode"],
            row["word_errors"],
            "word edits,",
            row["role_errors"],
            "missed roles",
        )


if __name__ == "__main__":
    score(Path(sys.argv[1]))
