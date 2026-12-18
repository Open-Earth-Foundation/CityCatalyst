import json
import sys
from pathlib import Path

import pytest

from app.mock.fixtures import loader

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import convert_eval_run  # noqa: E402


@pytest.fixture
def local_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(loader, "LOCAL", tmp_path)
    return tmp_path


def write_local(local_dir, name, run_id):
    (local_dir / name).write_text(json.dumps({"runId": run_id}), encoding="utf-8")


def test_local_fixture_wins_for_matching_filename(local_dir):
    write_local(local_dir, "seattle.json", "seattle-local")
    write_local(local_dir, "buenos_aires.json", "ba-local")
    assert loader.extraction_for("Seattle_CAP_2018.pdf")["runId"] == "seattle-local"
    for name in ("Buenos_Aires_PAC.pdf", "buenos-aires-2020.pdf", "BUENOS AIRES.pdf"):
        assert loader.extraction_for(name)["runId"] == "ba-local"


def test_riverton_for_other_names(local_dir):
    write_local(local_dir, "seattle.json", "seattle-local")
    result = loader.extraction_for("cap-2020.pdf")
    assert result["runId"] == "run_placeholder"
    assert result is not loader.extraction_for("cap-2020.pdf")


def test_riverton_when_matching_local_file_is_missing(local_dir):
    assert loader.extraction_for("seattle.pdf")["runId"] == "run_placeholder"


def bundle():
    src = {"file": "plan.pdf", "page": 4, "quote": "The plan covers the city."}
    return {
        "stats": {},
        "warnings": [],
        "bundle": {
            "file": "plan.pdf",
            "pageCount": 40,
            "ocrModel": "ocr-x",
            "extractionModel": "llm-y",
            "values": [
                {
                    "fieldId": "A1.1",
                    "value": "City boundary.",
                    "source": src,
                    "origin": "ai_draft",
                    "confirmed": False,
                }
            ],
            "uncoveredFields": ["A1.2a", "E1.1a"],
            "figures": [{"page": 9, "imageId": "img-1", "caption": None}],
            "dropped": [
                {
                    "fieldId": "C1.2a",
                    "page": 12,
                    "quote": "Short",
                    "reason": "quote_too_short",
                },
                {
                    "fieldId": "D1.1a",
                    "page": None,
                    "quote": None,
                    "reason": "invalid_value",
                },
            ],
        },
    }


def test_convert_maps_uncovered_and_dropped():
    result = convert_eval_run.convert(bundle())
    states = {f["fieldId"]: f["state"] for f in result["coverage"]["fields"]}
    assert [f for f, s in states.items() if s == "not_found_in_scope"] == [
        "A1.2a",
        "E1.1a",
    ]
    assert len(states) == 12
    assert states["A1.1"] == "found"
    assert states["C1.2a"] == states["D1.1a"] == "ambiguous"
    assert states["A2.1a"] == "not_searched"
    assert result["coverage"]["documentPages"] == 40
    assert result["coverage"]["pagesRead"] == [4]
    assert [
        (i["fieldId"], i["page"], i["quote"], i["code"]) for i in result["issues"]
    ] == [
        ("C1.2a", 12, "Short", "quote_too_short"),
        ("D1.1a", None, None, "invalid_value"),
    ]
    assert result["lineage"] == {"ocrModel": "ocr-x", "extractionModel": "llm-y"}
    assert "figures" not in json.dumps(result)
    assert result["qualityStatus"] == "needs_review"


def test_convert_maps_values_to_observations_and_evidence():
    result = convert_eval_run.convert(bundle())
    (obs,) = result["observations"]
    (ev,) = result["evidence"]
    assert obs["fieldId"] == "A1.1"
    assert obs["printed"] == {"value": "City boundary."}
    assert obs["verification"] == {"status": "verified"}
    assert obs["claimEvidence"] == {"value": ev["id"]}
    assert (ev["page"], ev["quote"]) == (4, "The plan covers the city.")


def test_convert_accepts_a_bare_bundle():
    assert (
        convert_eval_run.convert(bundle()["bundle"])["lineage"]["ocrModel"] == "ocr-x"
    )


def test_main_writes_local_fixture(tmp_path, monkeypatch):
    run = tmp_path / "run-1.json"
    run.write_text(json.dumps(bundle()), encoding="utf-8")
    monkeypatch.setattr(loader, "LOCAL", tmp_path / "local")
    convert_eval_run.main([str(run), "seattle"])
    written = json.loads((tmp_path / "local" / "seattle.json").read_text("utf-8"))
    assert written["contractVersion"] == "1"
    assert written["adapter"] == {"id": "crva.risk_fields", "version": "0.1.0"}


def test_upload_of_matching_file_gets_the_local_result(client, crva_id, local_dir):
    from tests.conftest import upload

    (local_dir / "seattle.json").write_text(
        json.dumps(convert_eval_run.convert(bundle())), encoding="utf-8"
    )
    file = ("seattle_cap.pdf", b"%PDF-1.4", "application/pdf")
    run_id = upload(client, crva_id, file=file)["jobs"][0]["runId"]
    result = client.get(f"/extraction-runs/{run_id}/result").json()
    assert result["runId"] == run_id
    assert result["lineage"]["ocrModel"] == "ocr-x"
