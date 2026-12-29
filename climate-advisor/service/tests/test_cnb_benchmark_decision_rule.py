"""Offline checks of the CNB benchmark's better-or-worse decision rule."""

import json
from copy import deepcopy
from pathlib import Path

import pytest

from benchmark.cnb.golden_set.baseline import (
    ALPHA,
    OUTCOMES,
    compare_reports,
    comparison_exit_code,
    holm_adjust,
    metric_direction,
    render_comparison,
    sign_test_p_value,
)
from benchmark.cnb.scripts.compare import main as compare_main

ROOT = Path(__file__).resolve().parents[2] / "benchmark/cnb"
BASELINE_RUN = ROOT / "results/runs/20261117-baseline-cc1242"


def facts(down: int = 0, up: int = 0, same: int = 0, *, after: bool) -> dict:
    """An extraction stage whose first ``down`` facts regress and next ``up`` improve."""
    verdicts = (
        [("missing" if after else "covered")] * down
        + [("covered" if after else "missing")] * up
        + ["covered"] * same
    )
    return {"judgment": {"facts": [{"id": f"f{i}", "verdict": v} for i, v in enumerate(verdicts)]}}


def defects(down: int = 0, up: int = 0, same: int = 0, *, after: bool) -> dict:
    """A verification stage whose first ``down`` defects are missed and next ``up`` found."""
    verdicts = (
        [("missed" if after else "detected")] * down
        + [("detected" if after else "missed")] * up
        + ["detected"] * same
    )
    return {"judgment": {"defects": [{"id": f"d{i}", "verdict": v} for i, v in enumerate(verdicts)]}}


def run(run_id: str, **stages: dict) -> dict:
    return {
        "run_id": run_id, "completed": True, "expected_fixture_ids": ["city"],
        "requested_stages": list(stages), "corpus_fingerprint": "corpus",
        "evaluator_fingerprint": "judge",
        "fixtures": [{"fixture_id": "city", "approval_status": "approved", **deepcopy(stages)}],
    }


def pair(**cells: tuple[int, int]) -> tuple[dict, dict]:
    """Baseline and candidate runs with (down, up) item flips per stage, plus steady items."""
    builders = {"extraction": facts, "verification": defects}
    base = run("base", **{s: builders[s](*n, same=5, after=False) for s, n in cells.items()})
    cand = run("cand", **{s: builders[s](*n, same=5, after=True) for s, n in cells.items()})
    return base, cand


def test_exact_sign_test_p_values_match_hand_computation():
    # 2 * sum_{k<=min} C(n, k) / 2^n, capped at 1.
    assert sign_test_p_value(0, 0) == 1.0
    assert sign_test_p_value(1, 0) == 1.0
    assert sign_test_p_value(5, 0) == 2 / 32
    assert sign_test_p_value(0, 6) == 2 / 64
    assert sign_test_p_value(12, 1) == 2 * (1 + 13) / 2**13
    assert sign_test_p_value(8, 0) == 2 / 256
    assert sign_test_p_value(9, 1) == 2 * (1 + 10) / 2**10
    assert sign_test_p_value(3, 3) == 1.0
    assert sign_test_p_value(41, 35) == pytest.approx(0.5666, abs=1e-4)
    assert holm_adjust([0.01, 0.04, 0.03]) == pytest.approx([0.03, 0.06, 0.06])


def test_one_flipped_item_is_unconfirmed_and_exits_3(tmp_path):
    base, cand = pair(extraction=(1, 0))
    comparison = compare_reports(cand, base)
    assert comparison["outcome"] == "unconfirmed"
    assert comparison["quality_regression"] is False
    assert [i["id"] for i in comparison["rows"][0]["regressed_items"]] == ["fact:f0"]
    assert comparison_exit_code(comparison) == 3
    for report in (base, cand):
        folder = tmp_path / report["run_id"]
        folder.mkdir()
        (folder / "report.json").write_text(json.dumps(report), encoding="utf8")
        (folder / "viewer.js").write_text("window.GOLDEN_RUN = {};", encoding="utf8")
    assert compare_main(["--baseline-run", str(tmp_path / "base"), "--candidate-run",
                         str(tmp_path / "cand"), "--output", str(tmp_path / "review")]) == 3
    summary = (tmp_path / "review/comparison.md").read_text(encoding="utf8")
    assert "**Outcome: unconfirmed**" in summary and "`fact:f0`" in summary


def test_balanced_same_code_rerun_is_unconfirmed():
    base, cand = pair(extraction=(41, 35))
    comparison = compare_reports(cand, base)
    overall = comparison["sign_test"]["overall"]
    assert (overall["regressed"], overall["improved"]) == (41, 35)
    assert overall["p_value"] > ALPHA
    assert comparison["outcome"] == "unconfirmed"
    assert comparison_exit_code(comparison) == 3


def test_many_regressions_against_one_improvement_is_regressed():
    base, cand = pair(extraction=(12, 1))
    comparison = compare_reports(cand, base)
    overall = comparison["sign_test"]["overall"]
    assert overall["p_value"] == pytest.approx(28 / 8192)
    # One stage holds every change, so it is not tested twice.
    assert comparison["sign_test"]["tests"] == 1
    assert overall["p_adjusted"] == overall["p_value"]
    assert comparison["outcome"] == "regressed"
    assert comparison["quality_regression"] is True
    assert comparison_exit_code(comparison) == 1


def test_regression_confined_to_one_stage_is_confirmed_there():
    base, cand = pair(extraction=(10, 12), verification=(8, 0))
    comparison = compare_reports(cand, base)
    tests = comparison["sign_test"]
    assert (tests["overall"]["regressed"], tests["overall"]["improved"]) == (18, 12)
    assert tests["overall"]["p_value"] > ALPHA
    assert tests["tests"] == 3
    # Holm: smallest p (2/256) times three tests.
    assert tests["stages"]["verification"]["p_adjusted"] == pytest.approx(3 * 2 / 256)
    assert comparison["outcome"] == "regressed"
    assert comparison_exit_code(comparison) == 1


def test_confirmed_improvement_and_no_change():
    base, cand = pair(extraction=(1, 12))
    comparison = compare_reports(cand, base)
    assert comparison["outcome"] == "improved"
    assert comparison_exit_code(comparison) == 0
    unchanged = compare_reports(deepcopy(base), base)
    assert unchanged["outcome"] == "unchanged"
    assert comparison_exit_code(unchanged) == 0


def test_new_integrity_failure_is_decisive():
    base, cand = pair(extraction=(0, 0))
    cand["fixtures"][0]["extraction"]["integrity_failures"] = ["excerpt 3: invalid locator page-9"]
    comparison = compare_reports(cand, base)
    assert comparison["outcome"] == "regressed"
    assert comparison["new_hard_failures"] == 1
    assert comparison_exit_code(comparison) == 1

    base, cand = pair(extraction=(0, 0), verification=(0, 12))
    cand["fixtures"][0]["extraction"]["integrity_failures"] = ["empty chapter: finance"]
    assert compare_reports(cand, base)["outcome"] == "mixed"

    # The same failure at another excerpt position is not new.
    base, cand = pair(extraction=(0, 0))
    base["fixtures"][0]["extraction"]["integrity_failures"] = ["excerpt finance/2: invalid locator page-9"]
    cand["fixtures"][0]["extraction"]["integrity_failures"] = ["excerpt finance/5: invalid locator page-9"]
    assert compare_reports(cand, base)["outcome"] == "unchanged"


def test_items_that_differ_across_baseline_repeats_are_flaky_and_excluded():
    base, cand = pair(extraction=(12, 0))
    repeat = deepcopy(cand)
    repeat["run_id"] = "repeat"
    comparison = compare_reports(cand, base, [repeat])
    row = comparison["rows"][0]
    assert comparison["noise_measured"] is True
    assert len(row["flaky_items"]) == 12
    assert not row["regressed_items"]
    assert comparison["outcome"] == "unchanged"
    # Without the repeat the same flips are a confirmed regression.
    assert compare_reports(cand, base)["outcome"] == "regressed"


def test_counts_never_vote_and_metrics_are_context():
    base, cand = pair(verification=(0, 0))
    base["fixtures"][0]["verification"]["metrics"] = {
        "model_findings": 10, "duplicate_findings": 0, "false_alarms": 0, "false_alarm_rate": 0.0,
        "defect_recall": 1.0,
    }
    cand["fixtures"][0]["verification"]["metrics"] = {
        "model_findings": 10, "duplicate_findings": 4, "false_alarms": 5, "false_alarm_rate": 5 / 6,
        "defect_recall": 0.5,
    }
    for key in ("false_alarms", "clean_false_alarms", "duplicate_findings",
                "unsupported_changes", "collateral_edits"):
        assert metric_direction(key) is None
    comparison = compare_reports(cand, base)
    metrics = comparison["rows"][0]["metrics"]
    assert metrics["false_alarms"]["status"] is None
    assert metrics["false_alarm_rate"]["status"] == "worse"
    assert metrics["defect_recall"]["status"] == "worse"
    assert comparison["outcome"] == "unchanged"


def claims(*verdicts: tuple[str, str]) -> list[dict]:
    return [{"output": {"unit_id": f"retained/finance/{i}/{location}"}, "verdict": verdict,
             "self_contained": True, "supplied_verdict": None}
            for i, (location, verdict) in enumerate(verdicts)]


def test_unjudged_output_is_not_an_improvement():
    base, cand = pair(extraction=(0, 0))
    base["fixtures"][0]["extraction"]["judgment"]["claims"] = claims(
        ("page-2", "supported"), ("page-3", "unsupported"),
    )
    # The judge left page-3 out of the candidate's claims.
    cand["fixtures"][0]["extraction"]["judgment"]["claims"] = claims(("page-2", "supported"))
    comparison = compare_reports(cand, base)
    row = comparison["rows"][0]
    assert not row["improved_items"]
    assert [i["id"] for i in row["unjudged_items"]] == ["claim-verdict:retained/finance/page-3"]
    assert comparison["unjudged_items"] == 1
    assert comparison["outcome"] == "unconfirmed"

    # Judged and supported, it is a real improvement.
    cand["fixtures"][0]["extraction"]["judgment"]["claims"] = claims(
        ("page-2", "supported"), ("page-3", "supported"),
    )
    row = compare_reports(cand, base)["rows"][0]
    assert [i["id"] for i in row["improved_items"]] == ["claim-verdict:retained/finance/page-3"]
    assert not row["unjudged_items"]


def test_zero_denominator_rate_is_not_applicable():
    base, cand = pair(verification=(0, 0))
    base["fixtures"][0]["verification"]["metrics"] = {
        "clean_model_findings": 0, "clean_false_alarm_rate": 0.0, "claim_support_rate": 1.0,
        "model_findings": 4, "duplicate_findings": 0, "false_alarm_rate": 0.25,
    }
    cand["fixtures"][0]["verification"]["metrics"] = {
        "clean_model_findings": 2, "clean_false_alarm_rate": 1.0,
        "model_findings": 4, "duplicate_findings": 0, "false_alarm_rate": 0.5,
    }
    metrics = compare_reports(cand, base)["rows"][0]["metrics"]
    assert metrics["clean_false_alarm_rate"]["status"] == "not_applicable"
    assert metrics["clean_false_alarm_rate"]["denominators"] == [0, 2]
    assert metrics["claim_support_rate"]["status"] == "not_applicable"
    assert metrics["false_alarm_rate"]["status"] == "worse"


def test_committed_baseline_one_flip_is_unconfirmed_not_regressed():
    baseline = json.loads((BASELINE_RUN / "report.json").read_text(encoding="utf-8"))
    assert compare_reports(deepcopy(baseline), baseline)["outcome"] == "unchanged"
    candidate = deepcopy(baseline)
    candidate["run_id"] = "candidate"
    row = next(r for r in candidate["fixtures"][0]["extraction"]["details"]["evidence_retention"]
               if r["status"] != "not_extracted")
    row["status"] = "not_extracted"
    comparison = compare_reports(candidate, baseline)
    assert comparison["sign_test"]["overall"]["regressed"] == 1
    assert comparison["outcome"] == "unconfirmed"
    assert comparison_exit_code(comparison) == 3
    summary = render_comparison(comparison, {})
    assert "| all stages | 1 | 0 | 1 | 1 |" in summary


def test_every_outcome_has_an_exit_code():
    codes = {o: comparison_exit_code({"outcome": o, "quality_regression": o in {"regressed", "mixed"}})
             for o in OUTCOMES}
    assert codes == {"improved": 0, "unchanged": 0, "regressed": 1, "mixed": 1,
                     "unconfirmed": 3, "unavailable": 3}


def test_false_alarms_and_invalid_raised_gaps_are_items():
    base, cand = pair(verification=(0, 0))
    stage = cand["fixtures"][0]["verification"]
    stage["judgment"]["findings"] = [
        {"unit_id": f"finding/{i}", "verdict": "false_alarm"} for i in range(3)
    ]
    stage["details"] = {"findings": [
        {"unit_id": f"finding/{i}", "target_chapter": "finance"} for i in range(3)
    ]}
    stage["metrics"] = {"clean_false_alarms": 1}
    base["fixtures"][0]["verification"]["metrics"] = {"clean_false_alarms": 0}
    stage["judgment"]["flagged_gaps"] = [{"unit_id": "gap/finance/budget", "verdict": "fabricated"}]
    row = compare_reports(cand, base)["rows"][0]
    assert sorted(i["id"] for i in row["regressed_items"]) == [
        "clean-false-alarm#1", "false-alarm:finance#1", "false-alarm:finance#2",
        "false-alarm:finance#3", "raised-gap:gap/finance/budget",
    ]


def test_coupled_items_of_one_location_count_as_one_unit():
    base, cand = pair(extraction=(0, 0))
    base["fixtures"][0]["extraction"]["judgment"]["claims"] = claims(("page-2", "supported"))
    claim = claims(("page-2", "unsupported"))[0]
    claim.update(self_contained=False, supplied_verdict="unsupported")
    cand["fixtures"][0]["extraction"]["judgment"]["claims"] = [claim]
    comparison = compare_reports(cand, base)
    row = comparison["rows"][0]
    assert sorted(i["id"] for i in row["regressed_items"]) == [
        "claim-context:retained/finance/page-2", "claim-supplied_verdict:retained/finance/page-2",
        "claim-verdict:retained/finance/page-2",
    ]
    assert (row["regressed_units"], row["improved_units"]) == (1, 0)
    overall = comparison["sign_test"]["overall"]
    assert (overall["regressed"], overall["regressed_items"]) == (1, 3)
    assert comparison["outcome"] == "unconfirmed"

    # Six false alarms from one chapter are one unit, not a confirmed regression.
    base, cand = pair(verification=(0, 0))
    stage = cand["fixtures"][0]["verification"]
    stage["judgment"]["findings"] = [{"unit_id": f"finding/{i}", "verdict": "false_alarm"} for i in range(6)]
    stage["details"] = {"findings": [
        {"unit_id": f"finding/{i}", "target_chapter": "finance"} for i in range(6)
    ]}
    comparison = compare_reports(cand, base)
    assert comparison["sign_test"]["overall"]["regressed"] == 1
    assert comparison["outcome"] == "unconfirmed"


def test_judged_contradiction_is_a_regressed_item():
    base, cand = pair(extraction=(0, 0))
    located = claims(("page-2", "supported"), ("page-3", "supported"))
    base["fixtures"][0]["extraction"]["judgment"]["claims"] = deepcopy(located)
    cand["fixtures"][0]["extraction"]["judgment"]["claims"] = deepcopy(located)
    cand["fixtures"][0]["extraction"]["judgment"]["contradictions"] = [{"output_refs": [
        {"unit_id": "retained/finance/0/page-2", "quote": "budget is 5"},
        {"unit_id": "retained/finance/1/page-3", "quote": "budget is 7"},
    ]}]
    row = compare_reports(cand, base)["rows"][0]
    key = "contradiction:retained/finance/page-2 + retained/finance/page-3#1"
    assert key in [i["id"] for i in row["regressed_items"]]
    assert key not in [i["id"] for i in row["unjudged_items"]]


def test_integrity_failure_that_only_moved_is_not_a_hard_failure():
    base, cand = pair(extraction=(0, 0))
    base["fixtures"][0]["extraction"]["integrity_failures"] = ["excerpt 2: invalid locator page-9"]
    cand["fixtures"][0]["extraction"]["integrity_failures"] = ["excerpt 2: invalid locator page-4"]
    comparison = compare_reports(cand, base)
    assert comparison["new_hard_failures"] == 0
    assert comparison["outcome"] == "unconfirmed"
    assert comparison_exit_code(comparison) == 3


def test_flaky_item_outside_the_baseline_range_is_listed_and_unconfirmed():
    base, cand = pair(extraction=(0, 0))
    base["fixtures"][0]["extraction"]["judgment"]["facts"][0]["verdict"] = "covered"
    repeat = deepcopy(base)
    repeat["run_id"] = "repeat"
    repeat["fixtures"][0]["extraction"]["judgment"]["facts"][0]["verdict"] = "partially_covered"
    cand["fixtures"][0]["extraction"]["judgment"]["facts"][0]["verdict"] = "missing"
    comparison = compare_reports(cand, base, [repeat])
    flaky = comparison["rows"][0]["flaky_items"]
    assert [(i["id"], i["outside_range"]) for i in flaky] == [("fact:f0", True)]
    assert not comparison["rows"][0]["regressed_items"]
    assert comparison["outcome"] == "unconfirmed"
    assert "outside the baseline runs' range" in render_comparison(comparison, {})

    # Inside the range, the flaky item is no change at all.
    cand["fixtures"][0]["extraction"]["judgment"]["facts"][0]["verdict"] = "partially_covered"
    comparison = compare_reports(cand, base, [repeat])
    assert comparison["rows"][0]["flaky_items"][0]["outside_range"] is False
    assert comparison["outcome"] == "unchanged"


def test_clean_false_alarms_need_the_clean_draft_measured_in_every_run():
    base, cand = pair(verification=(0, 0))
    cand["fixtures"][0]["verification"]["metrics"] = {"clean_false_alarms": 3}
    row = compare_reports(cand, base)["rows"][0]
    assert not row["regressed_items"]
    assert sorted(i["id"] for i in row["unjudged_items"]) == [
        "clean-false-alarm#1", "clean-false-alarm#2", "clean-false-alarm#3",
    ]
    base["fixtures"][0]["verification"]["metrics"] = {"clean_false_alarms": 0}
    row = compare_reports(cand, base)["rows"][0]
    assert len(row["regressed_items"]) == 3 and not row["unjudged_items"]
    assert row["regressed_units"] == 1
