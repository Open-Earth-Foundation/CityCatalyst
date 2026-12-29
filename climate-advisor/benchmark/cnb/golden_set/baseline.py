"""Explicit baseline identity, comparable evaluation contracts, and review summaries."""

from __future__ import annotations

import hashlib
import json
import math
import re
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote

from benchmark.cnb.golden_set.judge import OUTPUT_TYPES
from benchmark.cnb.golden_set.models import STAGES


def content_digest(value: Any) -> str:
    """Hash canonical JSON so equal-length edits cannot appear unchanged."""
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


def artifact_digest(directory: Path) -> str:
    """Bind an approved run to all its reports, raw outputs and snapshot."""
    return content_digest(
        {
            path.relative_to(directory).as_posix(): hashlib.sha256(
                path.read_bytes()
            ).hexdigest()
            for path in sorted(directory.rglob("*"))
            if path.is_file()
        }
    )


def evaluation_fingerprints(
    fixtures: list[Any],
    judge: dict[str, Any] | None,
    judge_prompts: dict[str, str],
) -> dict[str, str]:
    """Fingerprint only what defines a score: the answer key and the judge.

    Pass every fixture in the corpus and all four judge prompts, not just the
    selected ones, so a partial run stays comparable on the scope it covers.
    Approval metadata and report fields are left out: re-approving a fixture or
    adding a report field does not change how outputs are judged.
    """
    corpus = [
        {
            "fixture": item.fixture.model_dump(mode="json", exclude={"approval"}),
            "source": item.markdown,
            "drafting_input": item.drafting_input.model_dump(mode="json")
            if item.drafting_input
            else None,
            "reference_draft": item.reference_draft.model_dump(mode="json")
            if item.reference_draft
            else None,
        }
        for item in fixtures
    ]
    return {
        "corpus": content_digest(corpus),
        "judge_policy": content_digest(
            {
                "prompts": judge_prompts,
                "judge": judge,
                "comparison_policy": 4,
                # Scoring, judge invocation and input-building code, and the judge's
                # structured-output schemas; not report contracts. A scorer-only change
                # can be applied to saved runs with scripts/rescore.py.
                "scorers": {
                    name: hashlib.sha256(
                        Path(__file__).with_name(name).read_text(encoding="utf-8").encode("utf-8")
                    ).hexdigest()
                    for name in (
                        "core.py", "chapters.py", "verification.py", "editing.py",
                        "chat_options.py", "judge.py", "workspace.py",
                    )
                },
                "judge_schemas": {
                    stage: content_digest(output.model_json_schema())
                    for stage, output in OUTPUT_TYPES.items()
                },
            }
        ),
    }


def incompatibility(baseline: dict[str, Any], candidate: dict[str, Any]) -> list[str]:
    """Why two saved reports' scores cannot be compared; the viewer applies the same rule."""
    keys = ("corpus_fingerprint", "evaluator_fingerprint")
    if not all(report.get(key) for report in (baseline, candidate) for key in keys):
        return ["a run predates evaluation fingerprints"]
    reasons = []
    if problem := baseline_execution_problem(baseline):
        reasons.append(problem)
    if baseline["corpus_fingerprint"] != candidate["corpus_fingerprint"]:
        reasons.append("fixtures or golden expectations changed")
    if baseline["evaluator_fingerprint"] != candidate["evaluator_fingerprint"]:
        reasons.append("judge model, prompts or scoring changed")
    return reasons


def _validate_baseline_scope(report: dict[str, Any], *, require_approval: bool = True) -> None:
    """Check execution and declared coverage. Promotion also requires human approval."""
    if report.get("completed") is not True or report.get("run_errors"):
        raise ValueError("Baseline evaluation is incomplete or contains run errors")
    fixtures = report.get("fixtures", [])
    if not isinstance(fixtures, list) or not all(
        isinstance(item, dict) for item in fixtures
    ):
        raise ValueError("Baseline fixture reports must be JSON objects")
    expected = report.get("expected_fixture_ids", [])
    actual = [item["fixture_id"] for item in fixtures]
    stages = report.get("requested_stages", [])
    if (
        not expected
        or len(set(actual)) != len(actual)
        or set(actual) != set(expected)
        or not stages
        or set(stages) - set(STAGES)
    ):
        raise ValueError("Baseline report scope is incomplete")
    for fixture in fixtures:
        if require_approval and (fixture.get("approval_status") != "approved" or fixture.get("approval_errors")):
            raise ValueError("Baseline ground truth is not approved")
        if any(
            not isinstance(fixture.get(stage), dict)
            or not fixture[stage].get("judgment")
            or fixture[stage].get("evaluation_errors")
            for stage in stages
        ):
            raise ValueError("Baseline contains unavailable judgments")


def baseline_execution_problem(report: dict[str, Any]) -> str | None:
    """Explain an unusable reference run independently of its promotion status."""
    try:
        _validate_baseline_scope(report, require_approval=False)
    except (ValueError, KeyError, TypeError) as exc:
        return str(exc)
    return None


def load_approved_baseline(
    manifest_path: Path, results_dir: Path, fingerprints: dict[str, str]
) -> tuple[Path | None, dict[str, Any]]:
    """Validate approval, immutable content and evaluation compatibility; never promote runs."""
    if not manifest_path.exists():
        return None, {
            "status": "unavailable",
            "reason": "No approved baseline manifest",
        }
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        if not isinstance(manifest, dict):
            raise ValueError("Baseline manifest must be a JSON object")
        if manifest.get("status") != "approved":
            return None, {
                "status": "unavailable",
                "reason": "Baseline is pending human approval",
            }
        approval = manifest.get("approval") or {}
        if not isinstance(approval, dict) or not all(
            isinstance(approval.get(key), str) and approval[key].strip()
            for key in ("reviewer", "approved_at", "reference")
        ):
            raise ValueError("Approved baseline lacks approval provenance")
        approved_at = datetime.fromisoformat(
            approval["approved_at"].replace("Z", "+00:00")
        )
        if approved_at.replace(tzinfo=approved_at.tzinfo or UTC) > datetime.now(UTC):
            raise ValueError("Baseline approval date is in the future")
        run_id = manifest["run_id"]
        if not isinstance(run_id, str) or not re.fullmatch(
            r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}", run_id
        ):
            raise ValueError("Invalid baseline run ID")
        directory = results_dir / "runs" / run_id
        if not directory.resolve().is_relative_to(results_dir.resolve()):
            raise ValueError("Baseline run escapes the approved results directory")
        report_path = directory / "report.json"
        if (
            hashlib.sha256(report_path.read_bytes()).hexdigest()
            != manifest["report_sha256"]
        ):
            raise ValueError("Approved report content changed")
        if artifact_digest(directory) != manifest["artifact_sha256"]:
            raise ValueError("Approved run artifacts changed")
        report = json.loads(report_path.read_text(encoding="utf-8"))
        if not isinstance(report, dict):
            raise ValueError("Baseline report must be a JSON object")
        recorded = {
            "corpus": report.get("corpus_fingerprint"),
            "judge_policy": report.get("evaluator_fingerprint"),
        }
        if report.get("run_id") != run_id or recorded != manifest.get("fingerprints"):
            raise ValueError(
                "Baseline manifest does not match the saved report identity and fingerprints"
            )
        if not all(
            isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value)
            for value in recorded.values()
        ):
            raise ValueError("Baseline lacks evaluation fingerprints")
        _validate_baseline_scope(report)
        if manifest.get("fingerprints") != fingerprints:
            return None, {
                "status": "incompatible",
                "reason": "Corpus, stages or judge policy changed",
                "baseline_run_id": run_id,
            }
        if not (directory / "viewer.js").is_file():
            raise ValueError("Approved run has no immutable viewer snapshot")
        repeat_ids = [
            _checked_repeat(results_dir, entry, report)
            for entry in manifest.get("repeats", [])
        ]
        if len(set([run_id, *repeat_ids])) != 1 + len(repeat_ids):
            raise ValueError("Baseline repeats must be distinct runs")
        return directory, {
            "status": "comparable",
            "baseline_run_id": run_id,
            "repeat_run_ids": repeat_ids,
            "approval": approval,
            "report_sha256": manifest["report_sha256"],
            "artifact_sha256": manifest["artifact_sha256"],
        }
    except (OSError, ValueError, KeyError, TypeError) as exc:
        return None, {"status": "incompatible", "reason": str(exc)}


# Verdict quality per judge vocabulary; an item regresses when its rank drops.
VERDICT_RANK = {
    "covered": 2, "partially_covered": 1, "missing": 0, "contradicted": -1,
    "satisfied": 2, "partially_satisfied": 1, "not_satisfied": 0,
    "flagged": 2, "partially_flagged": 1, "not_flagged": 0, "fabricated": -1,
    "detected": 2, "partially_detected": 1, "missed": 0,
    "in_chapter": 2, "misrouted": 1, "not_extracted": 0,
    "passed": 1, "failed": 0,
    "supported": 2, "partially_supported": 1, "uncertain": 0, "unsupported": 0,
}
# Only rates have a direction; counts such as false_alarms are context.
LOWER_IS_BETTER = {"false_alarm_rate", "clean_false_alarm_rate"}
HIGHER_IS_BETTER_SUFFIXES = (
    "_rate", "_coverage", "_recall", "_validity", "_retained", "_in_chapter",
)
# Family-wise error rate of the sign tests that decide the outcome.
ALPHA = 0.05
OUTCOMES = ("improved", "regressed", "mixed", "unconfirmed", "unchanged", "unavailable")
CLEAN_DRAFT = "clean-draft"


def metric_direction(key: str) -> str | None:
    """``higher``, ``lower``, or None for counts that only give context."""
    if key in LOWER_IS_BETTER:
        return "lower"
    return "higher" if key.endswith(HIGHER_IS_BETTER_SUFFIXES) else None


def rate_denominator(key: str, stage: dict[str, Any]) -> float | None:
    """How many items a stored rate was computed over, when the report shows it.

    Rates that the scorers omit at zero (for example ``claim_support_rate``) are
    simply absent; None here means the report does not record the count.
    ``clean_false_alarm_rate`` uses all clean findings, a superset of its real
    denominator (findings that are not duplicates), so it is zero exactly when
    the validator raised nothing on the clean draft.
    """
    metrics = stage.get("metrics") or {}
    judgment = stage.get("judgment") or {}
    cases = judgment.get("cases") or []
    outcomes = {
        check["case_id"]: check["expected_outcome"]
        for check in (stage.get("details") or {}).get("cases", [])
        if "expected_outcome" in check
    }
    counts = {
        "false_alarm_rate": lambda: metrics["model_findings"] - metrics["duplicate_findings"],
        "clean_false_alarm_rate": lambda: metrics["clean_model_findings"],
        "flagged_gap_validity": lambda: metrics["flagged_gaps"],
        "gap_recall": lambda: sum(
            metrics[f"required_gaps_{v}"]
            for v in ("flagged", "partially_flagged", "not_flagged", "fabricated")
        ),
        "required_fact_coverage": lambda: sum(
            metrics[f"required_facts_{v}"]
            for v in ("covered", "partially_covered", "missing", "contradicted")
        ),
        "desirable_fact_coverage": lambda: metrics["desirable_pairs"],
        "topic_coverage": lambda: len(judgment["topics"]),
        "defect_recall": lambda: len(judgment["defects"]),
        "strict_defect_recall": lambda: len(judgment["defects"]),
        "case_pass_rate": lambda: len((stage.get("details") or {})["cases"]),
        # Card requirements count toward case success, but only edits change the draft.
        "expected_change_rate": lambda: sum(
            len(c.get("expected_changes") or []) for c in cases
            if outcomes.get(c["case_id"], "edit") == "edit"
        ),
        "preservation_rate": lambda: sum(len(c.get("preserved") or []) for c in cases),
        "pair_evidence_in_chapter": lambda: len((stage.get("details") or {})["evidence_retention"]),
    }
    if key not in counts:
        return None
    try:
        return counts[key]()
    except (KeyError, TypeError):
        return None


def sign_test_p_value(regressed: int, improved: int) -> float:
    """Exact two-sided binomial p-value for R down and I up flips at p = 0.5.

    Under "same pipeline quality" a changed item is as likely to move up as down.
    """
    n = regressed + improved
    if n == 0:
        return 1.0
    tail = sum(math.comb(n, k) for k in range(min(regressed, improved) + 1))
    return min(1.0, 2 * tail / 2**n)


def holm_adjust(p_values: list[float]) -> list[float]:
    """Holm step-down adjusted p-values, in the input order."""
    order = sorted(range(len(p_values)), key=lambda i: p_values[i])
    adjusted = [1.0] * len(p_values)
    running = 0.0
    for rank, index in enumerate(order):
        running = max(running, min(1.0, (len(p_values) - rank) * p_values[index]))
        adjusted[index] = running
    return adjusted


def comparison_exit_code(comparison: dict[str, Any], unavailable: bool = False) -> int:
    """0 improved or unchanged, 1 confirmed regressed or mixed, 3 unavailable or unconfirmed."""
    if unavailable or comparison.get("evaluation_unavailable") or comparison.get("outcome") in {
        "unavailable", "unconfirmed",
    }:
        return 3
    return 1 if comparison.get("quality_regression") else 0


def verdict_items(stage: dict[str, Any]) -> dict[str, str]:
    """Stable item IDs and verdicts of one stage report, the unit of a regression.

    Items are expected facts, topics, gaps, chapters, seeded defects, edit cases
    and extraction evidence rows. Their IDs come from the golden set, so the
    judge's free-text reasons never decide what changed.
    """
    judgment = stage.get("judgment") or {}
    details = stage.get("details") or {}
    items = {}
    fields = (
        ("facts", "id"),
        ("topics", "id"),
        ("gaps", "id"),
        ("chapters", "chapter_ref"),
        ("defects", "id"),
    )
    for field, key in fields:
        for item in judgment.get(field) or []:
            items[f"{field[:-1]}:{item[key]}"] = item["verdict"]
    for case in details.get("cases") or []:
        if "passed" in case:
            items[f"case:{case['case_id']}"] = "passed" if case["passed"] else "failed"
    for row in details.get("evidence_retention") or []:
        items[f"evidence:{row['id']}"] = row["status"]
    return items


def _output_location(unit_id: str) -> str:
    """Use the receiving chapter and source anchor independently of quotation order."""
    return re.sub(r"^(retained/(?:[^/]+/)?)\d+/", r"\1", unit_id)


def _integrity_key(failure: str) -> str:
    """Drop the excerpt's position so reordered quotations keep the same failure ID."""
    return re.sub(r"^excerpt ((?:[^/:]+/)?)\d+:", r"excerpt \1#:", failure)


def _observed_failures(
    stage: dict[str, Any], locations: dict[str, set[str]] | None = None
) -> dict[str, str]:
    """Group structured quality failures by output location. Explanatory prose is ignored.

    ``locations`` receives, per judge-reported failure, the output locations the
    judge must have judged for its absence in another run to mean "healthy".
    Integrity failures are deterministic and need no judge.
    """
    locations = {} if locations is None else locations
    integrity = Counter(_integrity_key(f) for f in stage.get("integrity_failures", []))
    items = {
        f"integrity:{failure}#{index}": "failed"
        for failure, count in integrity.items()
        for index in range(1, count + 1)
    }
    judgment = stage.get("judgment") or {}
    for claim in judgment.get("claims", []):
        location = _output_location(claim["output"]["unit_id"])
        if not claim["self_contained"]:
            items[f"claim-context:{location}"] = "failed"
            locations[f"claim-context:{location}"] = {location}
        for field in ("verdict", "supplied_verdict"):
            verdict = claim.get(field)
            if verdict is None or verdict == "supported":
                continue
            key = f"claim-{field}:{location}"
            locations[key] = {location}
            if VERDICT_RANK[verdict] < VERDICT_RANK[items.get(key, "supported")]:
                items[key] = verdict

    # Multiple distinct conflicts can involve the same output locations. Count each
    # distinct set of cited spans once and compare the counts, ignoring wording/order.
    groups = [("", judgment), *((f"{case['case_id']}:", case) for case in judgment.get("cases", []))]
    for prefix, group in groups:
        conflicts: dict[tuple[str, ...], set[tuple[tuple[str, str], ...]]] = {}
        for conflict in group.get("contradictions", []):
            spans = {(_output_location(ref["unit_id"]), ref["quote"]) for ref in conflict["output_refs"]}
            cited = tuple(sorted({location for location, _ in spans}))
            conflicts.setdefault(cited, set()).add(tuple(sorted(spans)))
        for cited, instances in conflicts.items():
            for index in range(1, len(instances) + 1):
                key = f"contradiction:{prefix}{' + '.join(cited)}#{index}"
                items[key] = "failed"
                # An edit case's judgment covers the whole case.
                locations[key] = {f"case:{prefix[:-1]}"} if prefix else set(cited)

    # The judge must give every raised gap and unmatched finding a verdict, so an
    # absent one was not produced and is healthy. False alarms count per chapter.
    for gap in judgment.get("flagged_gaps", []):
        if gap["verdict"] != "valid":
            items[f"raised-gap:{gap['unit_id']}"] = "failed"
    chapters = {
        finding["unit_id"]: finding.get("target_chapter")
        for finding in (stage.get("details") or {}).get("findings", [])
    }
    alarms = Counter(
        chapters.get(finding["unit_id"]) for finding in judgment.get("findings", [])
        if finding["verdict"] == "false_alarm"
    )
    for chapter, count in alarms.items():
        for index in range(1, count + 1):
            items[f"false-alarm:{chapter}#{index}"] = "failed"
    # A run that did not measure the clean draft has no clean-draft items at all.
    clean = (stage.get("metrics") or {}).get("clean_false_alarms") or 0
    for index in range(1, int(clean) + 1):
        items[f"clean-false-alarm#{index}"] = "failed"
        locations[f"clean-false-alarm#{index}"] = {CLEAN_DRAFT}
    return items


def _judged_locations(stage: dict[str, Any]) -> set[str]:
    """Output locations the judge gave a claim verdict for, the edit cases it judged,
    and the clean draft when its false alarms were measured."""
    judgment = stage.get("judgment") or {}
    clean = (stage.get("metrics") or {}).get("clean_false_alarms") is not None
    return {
        *(_output_location(claim["output"]["unit_id"]) for claim in judgment.get("claims", [])),
        *(f"case:{case['case_id']}" for case in judgment.get("cases", [])),
        *([CLEAN_DRAFT] if clean else []),
    }


def sign_unit(item: str) -> str:
    """The sign-test unit of an item: items one judgment or check yields together move together.

    The claim items of one output location are one unit, as are the numbered
    false alarms of one chapter, the clean-draft false alarms, the contradictions
    citing one set of locations, and repeats of one integrity failure.
    """
    if item.startswith(("claim-context:", "claim-verdict:", "claim-supplied_verdict:")):
        return "claim:" + item.split(":", 1)[1]
    if item.startswith(("false-alarm:", "clean-false-alarm#", "contradiction:", "integrity:")):
        return item.rsplit("#", 1)[0]
    return item


def _unit_counts(regressed: list[dict[str, Any]], improved: list[dict[str, Any]]) -> tuple[int, int]:
    """Regressed and improved units, each scored by the net direction of its items."""
    net: Counter[str] = Counter()
    for record in regressed:
        net[sign_unit(record["id"])] -= 1
    for record in improved:
        net[sign_unit(record["id"])] += 1
    return sum(v < 0 for v in net.values()), sum(v > 0 for v in net.values())


def _include_observed_failures(
    stages: list[dict[str, Any]], items: list[dict[str, str]]
) -> set[str]:
    """Compare the union of observed issues, using a healthy verdict for an absent issue.

    An absent issue is healthy only where the judge looked: returns the issues
    whose output location some run did not judge, which are not comparable.
    """
    locations: dict[str, set[str]] = {}
    observations = [_observed_failures(stage, locations) for stage in stages]
    judged = [_judged_locations(stage) for stage in stages]
    unjudged = set()
    for key in set().union(*(mapping.keys() for mapping in observations)):
        healthy = "supported" if key.startswith(("claim-verdict:", "claim-supplied_verdict:")) else "passed"
        for verdicts, observed in zip(items, observations, strict=True):
            verdicts[key] = observed.get(key, healthy)
        if any(not locations.get(key, set()) <= seen for seen in judged):
            unjudged.add(key)
    return unjudged


def _metric_change(
    key: str,
    values: list[float],
    candidate: float | None,
    denominators: list[float | None] | None = None,
) -> dict[str, Any]:
    """Delta against the baseline, and a status against the baseline runs' spread.

    Context for a reviewer only: metrics are derived from the items the outcome
    already counts, so they never vote. ``denominators`` lists the item counts
    behind the rate, baseline runs first and the candidate last, and is empty
    when the stage is not comparable. A rate over no items in some run, or
    present in only one run, is ``not_applicable``.
    """
    baseline = values[0] if values else None
    denominators = denominators or []
    change: dict[str, Any] = {
        "baseline": baseline,
        "candidate": candidate,
        "delta": None,
        "range": None,
        "status": None,
        "denominators": denominators,
    }
    direction = metric_direction(key)
    if direction is not None and denominators and (
        (baseline is None) != (candidate is None) or 0 in denominators
    ):
        change["status"] = "not_applicable"
    if baseline is None or candidate is None:
        return change
    change["delta"] = candidate - baseline
    change["range"] = [min(values), max(values)]
    if direction is None or change["status"]:
        return change
    low, high = change["range"]
    if low <= candidate <= high:
        change["status"] = "within_noise" if low < high else "same"
    else:
        up = candidate > high
        change["status"] = "better" if up == (direction == "higher") else "worse"
    return change


def repeat_problems(baseline: dict[str, Any], repeat: dict[str, Any]) -> list[str]:
    """Only independent runs of the same producer and scope can measure noise."""
    reasons = incompatibility(baseline, repeat)
    if not repeat.get("run_id") or repeat.get("run_id") == baseline.get("run_id"):
        reasons.append("repeat must have its own run ID")
    for key in ("code_version", "analysis_contract_version", "producer_prompt_versions",
                "models", "llm_config_sha256", "dependency_lock_sha256"):
        if not baseline.get(key) or baseline[key] != repeat.get(key):
            reasons.append(f"repeat producer identity differs or is unknown: {key}")
    for key in ("expected_fixture_ids", "requested_stages"):
        if set(baseline.get(key, [])) != set(repeat.get(key, [])):
            reasons.append(f"repeat scope differs: {key}")
    try:
        _validate_baseline_scope(repeat)
    except (ValueError, KeyError, TypeError) as exc:
        reasons.append(str(exc))
    return reasons


def _checked_repeat(results_dir: Path, entry: Any, baseline: dict[str, Any]) -> str:
    """Validate one repeat run of the baseline configuration and return its run ID.

    A repeat must be committed unchanged, complete, and scored under the same
    fingerprints; it only measures noise and is never a baseline on its own.
    """
    run_id = entry["run_id"]
    if not isinstance(run_id, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}", run_id):
        raise ValueError("Invalid baseline repeat run ID")
    directory = results_dir / "runs" / run_id
    report_path = directory / "report.json"
    if hashlib.sha256(report_path.read_bytes()).hexdigest() != entry["report_sha256"]:
        raise ValueError(f"Baseline repeat {run_id} report changed")
    if artifact_digest(directory) != entry["artifact_sha256"]:
        raise ValueError(f"Baseline repeat {run_id} artifacts changed")
    report = json.loads(report_path.read_text(encoding="utf-8"))
    if report.get("run_id") != run_id:
        raise ValueError(f"Baseline repeat {run_id} report identity differs")
    problems = repeat_problems(baseline, report)
    if problems:
        raise ValueError(f"Baseline repeat {run_id}: {', '.join(problems)}")
    return run_id


def load_repeat_reports(baseline_dir: Path, selection: dict[str, Any]) -> list[dict[str, Any]]:
    """Reports of the validated baseline repeats, which set the noise range."""
    return [
        json.loads((baseline_dir.parent / run_id / "report.json").read_text(encoding="utf-8"))
        for run_id in selection.get("repeat_run_ids", [])
    ]


def _sign_tests(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Sign tests over changed units, pooled and per stage, Holm-corrected together.

    A stage holding every change repeats the pooled test, so it is not counted twice.
    """
    def counts(selected: list[dict[str, Any]]) -> dict[str, Any]:
        regressed = sum(row["regressed_units"] for row in selected)
        improved = sum(row["improved_units"] for row in selected)
        return {
            "regressed": regressed,
            "improved": improved,
            "regressed_items": sum(len(row["regressed_items"]) for row in selected),
            "improved_items": sum(len(row["improved_items"]) for row in selected),
            "p_value": sign_test_p_value(regressed, improved),
            "p_adjusted": None,
        }

    overall = counts(rows)
    stages = {
        stage: counts([row for row in rows if row["stage"] == stage])
        for stage in dict.fromkeys(row["stage"] for row in rows)
    }
    changed = [t for t in [overall, *stages.values()] if t["regressed"] + t["improved"]]
    pooled = (overall["regressed"], overall["improved"])
    tested = [t for t in changed if t is overall or (t["regressed"], t["improved"]) != pooled]
    for test, adjusted in zip(tested, holm_adjust([t["p_value"] for t in tested]), strict=True):
        test["p_adjusted"] = adjusted
    for test in changed:
        if test["p_adjusted"] is None:
            test["p_adjusted"] = overall["p_adjusted"]
    return {"alpha": ALPHA, "tests": len(tested), "overall": overall, "stages": stages}


def _confirmed(test: dict[str, Any], direction: str) -> bool:
    other = "improved" if direction == "regressed" else "regressed"
    return (
        test["p_adjusted"] is not None
        and test["p_adjusted"] < ALPHA
        and test[direction] > test[other]
    )


def compare_reports(
    candidate: dict[str, Any],
    baseline: dict[str, Any] | None,
    repeats: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Compare a candidate with the baseline by item verdicts; metrics are context.

    Items are golden facts, topics, gaps, chapters, defects, edit cases and
    evidence rows, plus failures the judge or the integrity checks observed. An
    item whose verdict differs between the baseline and its ``repeats`` (other
    runs of the baseline configuration) is ``flaky`` and does not count. A
    judge-reported failure whose output location some run did not judge is
    ``unjudged`` and does not count either.

    The outcome comes from an exact sign test on regressed (R) and improved (I)
    units, pooled over the scope and per stage, Holm-corrected at ``ALPHA``.
    Items that one judgment yields together form one unit (``sign_unit``) scored
    by its net direction, because the test assumes independent units. A new
    integrity failure, when the stage has more integrity failures than every
    baseline run, is a confirmed regression on its own. ``outcome`` is improved,
    regressed, mixed (both confirmed), unconfirmed (items changed, or a flaky
    item left the baseline runs' range, but nothing is confirmed), unchanged (no
    countable item changed) or unavailable.
    """
    baselines = [baseline, *(repeats or [])] if baseline else []
    execution_problem = baseline_execution_problem(baseline) if baseline else None
    old = [{f["fixture_id"]: f for f in report.get("fixtures", [])} for report in baselines]
    new = {f["fixture_id"]: f for f in candidate.get("fixtures", [])}
    rows = []
    # Compare only the candidate's scope; a partial run is not missing the rest.
    fixture_ids = set(candidate.get("expected_fixture_ids") or new.keys())
    stages = [s for s in STAGES if s in (candidate.get("requested_stages") or STAGES)]
    for fid in sorted(fixture_ids):
        for stage in stages:
            before = [report.get(fid, {}).get(stage) or {} for report in old]
            after = new.get(fid, {}).get(stage) or {}
            errors = list(after.get("evaluation_errors", []))
            if execution_problem:
                errors.append(execution_problem)
            if not after.get("judgment"):
                errors.append("Stage or valid judgment unavailable")
            usable = [a for a in before if a.get("judgment") and not a.get("evaluation_errors")]
            if len(usable) < len(before):
                errors.append(f"Baseline or repeat lacks a valid {fid}/{stage} judgment")
            comparable = bool(before) and not errors

            # A missing expected item makes the comparison incomplete.
            regressed, improved, flaky, unjudged, hard = [], [], [], [], []
            regressed_units = improved_units = 0
            if comparable:
                base_items = [verdict_items(a) for a in usable]
                candidate_items = verdict_items(after)
                if any(previous.keys() != candidate_items.keys() for previous in base_items):
                    errors.append("Golden item IDs differ within the same fixture and stage")
                    comparable = False
                else:
                    not_judged = _include_observed_failures(
                        [*usable, after], [*base_items, candidate_items]
                    )
                    # Integrity checks are deterministic but check model output, so a
                    # failure that only moved anchor is not new: the count must rise.
                    integrity_rose = len(after.get("integrity_failures", [])) > max(
                        len(a.get("integrity_failures", [])) for a in usable
                    )
                    for item, verdict in sorted(candidate_items.items()):
                        previous = [items[item] for items in base_items]
                        record = {"id": item, "before": previous[0], "after": verdict}
                        ranks = [VERDICT_RANK[v] for v in previous]
                        if len(set(ranks)) > 1:
                            record["outside_range"] = not min(ranks) <= VERDICT_RANK[verdict] <= max(ranks)
                            flaky.append(record)
                        elif VERDICT_RANK[verdict] == ranks[0]:
                            continue
                        elif item in not_judged:
                            unjudged.append(record)
                        elif VERDICT_RANK[verdict] < ranks[0]:
                            regressed.append(record)
                            if item.startswith("integrity:") and integrity_rose:
                                hard.append(record)
                        else:
                            improved.append(record)
                    regressed_units, improved_units = _unit_counts(regressed, improved)

            # Step 2: metrics as context, with direction, noise and denominator.
            keys = sorted(
                {key for a in usable for key in a.get("metrics", {})}
                | after.get("metrics", {}).keys()
            )
            metrics = {
                key: _metric_change(
                    key,
                    [a["metrics"][key] for a in usable if key in a.get("metrics", {})]
                    if comparable
                    else [],
                    after.get("metrics", {}).get(key),
                    [rate_denominator(key, a) for a in [*usable, after]] if comparable else None,
                )
                for key in keys
            }
            rows.append(
                {
                    "fixture_id": fid,
                    "stage": stage,
                    "regressed_items": regressed,
                    "improved_items": improved,
                    "regressed_units": regressed_units,
                    "improved_units": improved_units,
                    "flaky_items": flaky,
                    "unjudged_items": unjudged,
                    "new_hard_failures": hard,
                    "quality_failures": sorted(
                        after.get("integrity_failures", []) + after.get("semantic_failures", [])
                    ),
                    "evaluation_errors": errors,
                    "metrics": metrics,
                    "baseline_usage": old[0].get(fid, {}).get("usage", {}).get(stage)
                    if old
                    else None,
                    "candidate_usage": new.get(fid, {}).get("usage", {}).get(stage),
                }
            )

    # Step 3: one outcome for the whole run, from items only.
    unavailable = (
        not baseline
        or candidate.get("completed") is False
        or bool(candidate.get("run_errors"))
        or not rows
        or any(row["evaluation_errors"] for row in rows)
    )
    tests = _sign_tests(rows)
    every_test = [tests["overall"], *tests["stages"].values()]
    worse = any(row["new_hard_failures"] for row in rows) or any(
        _confirmed(test, "regressed") for test in every_test
    )
    better = any(_confirmed(test, "improved") for test in every_test)
    changed = any(
        row["regressed_items"] or row["improved_items"] or row["unjudged_items"]
        or any(item.get("outside_range") for item in row["flaky_items"])
        for row in rows
    )
    if not baseline or unavailable:
        outcome = "unavailable"
    elif worse:
        outcome = "mixed" if better else "regressed"
    elif better:
        outcome = "improved"
    else:
        outcome = "unconfirmed" if changed else "unchanged"
    return {
        "candidate_run_id": candidate.get("run_id"),
        "baseline_run_ids": [report.get("run_id") for report in baselines],
        "noise_measured": len(baselines) > 1,
        "outcome": outcome,
        "sign_test": tests,
        "unjudged_items": sum(len(row["unjudged_items"]) for row in rows),
        "new_hard_failures": sum(len(row["new_hard_failures"]) for row in rows),
        "rows": rows,
        "quality_regression": outcome in {"regressed", "mixed"} if baseline else None,
        "quality_failures": any(row["quality_failures"] for row in rows),
        "evaluation_unavailable": unavailable,
        "baseline_wall_seconds": (baseline or {}).get("wall_seconds"),
        "candidate_wall_seconds": candidate.get("wall_seconds"),
    }


OUTCOME_MEANING = {
    "improved": "more units improved than chance explains",
    "regressed": "more units regressed than chance explains, or a new integrity failure",
    "mixed": "a confirmed regression and a confirmed improvement",
    "unconfirmed": "items changed, or a flaky item left the baseline runs' range, but one "
    "comparison cannot tell this from model "
    "variation; review the items below and rerun or add baseline repeats",
    "unchanged": "no countable item changed",
    "unavailable": "no valid comparison",
}


def _test_line(label: str, test: dict[str, Any]) -> str:
    adjusted = "not tested" if test["p_adjusted"] is None else f"{test['p_adjusted']:.3g}"
    return (
        f"| {label} | {test['regressed']} | {test['improved']} | "
        f"{test['p_value']:.3g} | {adjusted} | "
        f"{test.get('regressed_items', test['regressed'])} / {test.get('improved_items', test['improved'])} |"
    )


def render_comparison(comparison: dict[str, Any], delivery: dict[str, Any]) -> str:
    """A short review summary: outcome, the sign tests, changed items, and metric context."""
    selection = delivery.get("baseline", {})
    runs = len(comparison["baseline_run_ids"])
    noise = (
        f"noise measured: items that differ across {runs} baseline runs are flaky and excluded"
        if comparison["noise_measured"]
        else "noise not measured (one baseline run)"
    )
    outcome = comparison["outcome"]
    lines = [
        "# CNB benchmark review",
        "",
        f"**Outcome: {outcome}**: {OUTCOME_MEANING.get(outcome, '')}; {noise}.",
        f"Execution: **{delivery.get('execution', 'unknown')}**. Baseline: "
        f"**{selection.get('status', 'unavailable')}**: {selection.get('reason', '')}",
        f"Ground truth awaiting approval: {delivery.get('approval_pending', [])}. "
        f"Publication: **{delivery.get('publication', {}).get('status', 'preparing')}**.",
        "",
    ]
    tests = comparison.get("sign_test")
    if tests and outcome != "unavailable":
        lines += [
            f"Sign test on changed units (R regressed, I improved; the claim items of one "
            f"output location, or the numbered alarms of one chapter, count as one unit), "
            f"exact two-sided, Holm-corrected over {tests['tests']} test(s); confirmed when adjusted "
            f"p < {tests['alpha']}. New integrity failures: {comparison['new_hard_failures']}. "
            f"Changed items not comparable because a run did not judge their output: "
            f"{comparison['unjudged_items']}. Metrics are context and do not vote.",
            "",
            "| Scope | R units | I units | p | adjusted p | items down / up |",
            "| --- | ---: | ---: | ---: | ---: | ---: |",
            _test_line("all stages", tests["overall"]),
            *(_test_line(stage, test) for stage, test in tests["stages"].items()),
            "",
        ]
    lines.extend(f"- Execution error: {error}" for error in delivery.get("errors", []))
    candidate = quote(str(comparison["candidate_run_id"]), safe="")
    for row in comparison["rows"]:
        fid, stage = row["fixture_id"], row["stage"]
        link = f"index.html?run={candidate}#/f/{quote(fid, safe='')}/{stage}"
        lines += [f"## {fid} / {stage}", "", f"[Candidate evidence]({link})"]
        for key, label in (
            ("regressed_items", "Regressed"),
            ("improved_items", "Improved"),
            ("unjudged_items", "Not comparable, output not judged in one run"),
            ("flaky_items", "Flaky across baseline runs"),
        ):
            lines.extend(
                f"- {label}: `{item['id']}` {item['before']} → {item['after']}"
                + (" (outside the baseline runs' range)" if item.get("outside_range") else "")
                for item in row.get(key, [])
            )
        lines.extend(
            f"- Evaluation unavailable: {' '.join(str(e).split())[:300]}"
            for e in row["evaluation_errors"]
        )
        changed = {
            k: v for k, v in row["metrics"].items()
            if v["delta"] or (v["status"] == "not_applicable" and v["baseline"] != v["candidate"])
        }
        if changed:
            lines += ["", "| Metric | Baseline | Candidate | Change |", "| --- | ---: | ---: | --- |"]
            lines.extend(
                f"| {key} | {_fmt(v['baseline'])} | {_fmt(v['candidate'])} | {v['status'] or 'context'} |"
                for key, v in changed.items()
            )
        lines.append("")
    return "\n".join(lines) + "\n"


def _fmt(value: float | None) -> str:
    """Short numeric table cell."""
    return "–" if value is None else f"{value:.2f}"
