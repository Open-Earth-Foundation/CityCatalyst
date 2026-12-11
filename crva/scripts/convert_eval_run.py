"""Convert a crva-eval run output into a local mock extraction fixture.

Reads ``run-1.json`` from ``app/scripts/crva-eval`` (the adapter bundle, alone or
under a ``bundle`` key) and writes the PR #3504 checked-result shape to
``app/mock/fixtures/local/<city>.json``. That folder is gitignored: the output
comes from real city documents and must not be committed.

Run from crva/: uv run python scripts/convert_eval_run.py <run-1.json> <city>
where <city> is ``buenos_aires`` or ``seattle`` (the file names the mock matches).
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.mock.fixtures import loader  # noqa: E402
from app.routes.extraction import FIELD_IDS  # noqa: E402


def field_states(bundle: dict) -> list[dict]:
    """PR #3504 field coverage: found, uncovered, dropped only (ambiguous), or not searched."""
    found = {v["fieldId"] for v in bundle["values"]}
    uncovered = set(bundle["uncoveredFields"])
    dropped = {d["fieldId"] for d in bundle["dropped"]}

    def state(field_id: str) -> str:
        if field_id in found:
            return "found"
        if field_id in uncovered:
            return "not_found_in_scope"
        return "ambiguous" if field_id in dropped else "not_searched"

    return [{"fieldId": f, "state": state(f)} for f in FIELD_IDS]


def convert(run: dict) -> dict:
    """Map an adapter bundle to the checked-result shape; figures are dropped."""
    bundle = run.get("bundle", run)
    observations, evidence = [], []
    for n, value in enumerate(bundle["values"], start=1):
        source = value["source"]
        evidence.append(
            {
                "id": f"ev_{n}",
                "page": source["page"],
                "printedPageLabel": str(source["page"]),
                "quote": source["quote"],
            }
        )
        observations.append(
            {
                "observationId": f"obs_{n}",
                "fieldId": value["fieldId"],
                "printed": {"value": value["value"]},
                "claimEvidence": {"value": f"ev_{n}"},
                "verification": {"status": "verified"},
                "normalized": None,
            }
        )
    issues = [
        {
            "id": f"i{n}",
            "code": d["reason"],
            "observationId": None,
            "fieldId": d["fieldId"],
            "page": d["page"],
            "quote": d["quote"],
        }
        for n, d in enumerate(bundle["dropped"], start=1)
    ]
    return {
        "contractVersion": "1",
        "runId": "run_placeholder",
        "source": {"documentId": "doc_placeholder", "version": 1},
        "adapter": {"id": "crva.risk_fields", "version": "0.1.0"},
        "observations": observations,
        "evidence": evidence,
        "coverage": {
            "requestedScope": "full_document",
            "documentPages": bundle["pageCount"],
            "pagesRead": sorted({e["page"] for e in evidence}),
            "fields": field_states(bundle),
            "state": "assessed_in_scope",
        },
        "issues": issues,
        "qualityStatus": "needs_review" if issues else "ok",
        "lineage": {
            "ocrModel": bundle["ocrModel"],
            "extractionModel": bundle["extractionModel"],
        },
    }


def main(argv: list[str]) -> Path:
    if len(argv) != 2:
        raise SystemExit(__doc__)
    run_path, city = Path(argv[0]), argv[1]
    result = convert(json.loads(run_path.read_text(encoding="utf-8")))
    loader.LOCAL.mkdir(parents=True, exist_ok=True)
    out = loader.LOCAL / f"{city}.json"
    out.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"Wrote {out}")
    return out


if __name__ == "__main__":
    main(sys.argv[1:])
