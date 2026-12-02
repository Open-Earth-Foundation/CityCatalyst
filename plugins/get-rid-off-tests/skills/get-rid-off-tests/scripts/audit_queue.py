"""Build and checkpoint an ordered test-audit queue from test collection reports."""

import argparse
import json
from pathlib import Path
import re
import tempfile


VERDICTS = ("keep", "remove-candidate", "investigate")
ANSWERS = ("behavior", "regression", "existing_coverage", "production_seam")
PYTEST_EXCLUSIONS = re.compile(r"\b\d+ (?:tests? )?(?:skipped|deselected)\b")


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_state(path, state, *, create=False):
    mode = "x" if create else "w"
    if create:
        with path.open(mode, encoding="utf-8") as handle:
            json.dump(state, handle, ensure_ascii=False, indent=2)
        return
    with tempfile.NamedTemporaryFile(
        mode=mode, encoding="utf-8", dir=path.parent, delete=False
    ) as handle:
        temp = Path(handle.name)
        try:
            json.dump(state, handle, ensure_ascii=False, indent=2)
            handle.close()
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def relative_path(root, filename):
    return (root / filename).resolve().relative_to(root).as_posix()


def case(root, filename, name, runner, status, *, line=None, variant=None):
    return {
        "path": relative_path(root, filename),
        "name": name,
        "runner": runner,
        "status": status,
        "line": line,
        "variant": variant,
    }


def collect_jest(root, report):
    cases, gaps = [], []
    for suite in report["testResults"]:
        if suite["status"] == "failed":
            gaps.append(f"Jest could not collect {suite['name']}: {suite['message']}")
        for test in suite["assertionResults"]:
            status = test["status"]
            # Jest omits wouldRun for statically skipped and todo cases.
            if "wouldRun" not in test and status == "passed":
                raise ValueError("Jest report must come from --collectTests.")
            if status == "pending":
                status = "skipped"
            if status == "passed":
                status = "active" if test["wouldRun"] else "skipped"
            cases.append(case(
                root, suite["name"], test["fullName"], "jest", status,
                line=(test.get("location") or {}).get("line"),
            ))
    if not report["success"] and not gaps:
        gaps.append("Jest collection reported an unsuccessful run.")
    return cases, gaps


def playwright_suite(root, test_root, suite, parents):
    for spec in suite.get("specs", []):
        name = " › ".join([*parents, spec["title"]])
        for test in spec["tests"]:
            expected = test["expectedStatus"]
            status = "active" if expected == "passed" else expected
            yield case(
                root, test_root / spec["file"], name, "playwright", status,
                line=spec["line"], variant=test["projectName"],
            )
    for child in suite.get("suites", []):
        yield from playwright_suite(root, test_root, child, [*parents, child["title"]])


def collect_playwright(root, report):
    test_root = Path(report["config"]["rootDir"])
    cases = []
    for suite in report["suites"]:
        cases.extend(playwright_suite(root, test_root, suite, []))
    gaps = [f"Playwright: {error['message']}" for error in report["errors"]]
    return cases, gaps


def collect_pytest(root, invocation_dir, path):
    invocation_dir = (root / invocation_dir).resolve()
    cases, gaps = [], []
    for line in path.read_text(encoding="utf-8").splitlines():
        # Pytest's quiet node IDs start with an existing Python file followed by ::.
        filename, separator, name = line.partition("::")
        if separator and filename.endswith(".py") and (invocation_dir / filename).is_file():
            cases.append(case(root, invocation_dir / filename, name, "pytest", "collected"))
        elif line.startswith("ERROR ") or (
            (" collected" in line or line.startswith("==="))
            and PYTEST_EXCLUSIONS.search(line)
        ):
            gaps.append(f"pytest in {invocation_dir}: {line}")
    if not cases and not gaps:
        gaps.append(f"pytest in {invocation_dir}: no case IDs found in {path}")
    return cases, gaps


def initialize(args):
    root = args.root.resolve()
    cases, gaps = [], list(args.gap)
    for paths, collect in ((args.jest, collect_jest), (args.playwright, collect_playwright)):
        for path in paths:
            discovered, failures = collect(root, read_json(path))
            cases.extend(discovered)
            gaps.extend(failures)
    for invocation_dir, report in args.pytest:
        discovered, failures = collect_pytest(root, invocation_dir, Path(report))
        cases.extend(discovered)
        gaps.extend(failures)
    for path in args.inventory:
        for entry in read_json(path):
            cases.append(case(
                root, entry["path"], entry["name"], entry["runner"], entry["status"],
                line=entry.get("line"), variant=entry.get("variant"),
            ))
    if not cases and not gaps:
        raise ValueError("Provide a case inventory or record why collection is blocked.")

    # A stable sort preserves runner order within each file/configuration and
    # keeps identical names as distinct cases.
    cases.sort(key=lambda item: (item["path"], item["runner"], item["variant"] or ""))
    for index, item in enumerate(cases, start=1):
        item["id"] = f"T{index:05d}"
    state = {"root": str(root), "cases": cases, "gaps": gaps, "results": []}
    write_state(args.queue, state, create=True)
    return {"cases": len(cases), "gaps": gaps}


def next_batch(state, size):
    start = len(state["results"])
    remaining = state["cases"][start:start + size]
    if not remaining:
        return []
    first_path = remaining[0]["path"]
    return [item for item in remaining if item["path"] == first_path]


def record_results(args, state):
    batch = next_batch(state, args.batch_size)
    results = read_json(args.results)
    if not isinstance(results, list) or not results or not all(isinstance(item, dict) for item in results):
        raise ValueError("Results must be a non-empty JSON array of objects.")
    if [item.get("id") for item in results] != [item["id"] for item in batch]:
        raise ValueError("Results must cover exactly the current batch in order.")

    known = {item["id"] for item in state["cases"]}
    for item in results:
        item_id = item["id"]
        if item.get("verdict") not in VERDICTS:
            raise ValueError(f"{item_id}: unknown verdict.")
        for field in ANSWERS:
            if not isinstance(item.get(field), str) or not item[field].strip():
                raise ValueError(f"{item_id}: missing answer for {field}.")
        retained = item.get("retained_ids", [])
        if not isinstance(retained, list) or any(
            not isinstance(ref, str) or ref not in known or ref == item_id
            for ref in retained
        ):
            raise ValueError(f"{item_id}: retained_ids must refer to other queued cases.")

    fields = ("id", "verdict", *ANSWERS, "retained_ids")
    state["results"].extend(
        {field: item[field] for field in fields if field in item} for item in results
    )
    write_state(args.queue, state)
    return {"recorded": len(results), "pending": len(state["cases"]) - len(state["results"])}


def report(state):
    results = {item["id"]: item for item in state["results"]}
    conflicts = []
    findings = []
    for case_entry in state["cases"]:
        finding = results.get(case_entry["id"])
        if finding is None:
            continue
        findings.append({**case_entry, **finding})
        if finding["verdict"] != "remove-candidate":
            continue
        for ref in finding.get("retained_ids", []):
            if results.get(ref, {}).get("verdict") != "keep":
                conflicts.append({"candidate": finding["id"], "unconfirmed_guard": ref})
    pending = len(state["cases"]) - len(findings)
    return {
        "complete": not pending and not state["gaps"],
        "cases": len(state["cases"]),
        "pending": pending,
        "counts": {verdict: sum(item["verdict"] == verdict for item in findings) for verdict in VERDICTS},
        "gaps": state["gaps"],
        "conflicts": conflicts,
        "merge_groups": merge_groups(results, conflicts),
        "findings": findings,
    }


def merge_groups(results, conflicts):
    """Group candidates that name each other as guards.

    Such cases duplicate one behavior. Each group is consolidated into a
    single test that keeps every distinct assertion; deleting all of them
    would leave the behavior untested.
    """
    links = {}
    for conflict in conflicts:
        candidate, guard = conflict["candidate"], conflict["unconfirmed_guard"]
        if results.get(guard, {}).get("verdict") != "remove-candidate":
            continue
        links.setdefault(candidate, set()).add(guard)
        links.setdefault(guard, set()).add(candidate)
    groups, seen = [], set()
    for start in sorted(links):
        if start in seen:
            continue
        group, stack = set(), [start]
        while stack:
            node = stack.pop()
            if node not in group:
                group.add(node)
                stack.extend(links[node] - group)
        seen |= group
        groups.append(sorted(group))
    return groups


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--queue", type=Path, required=True)
    commands = parser.add_subparsers(dest="action", required=True)
    init = commands.add_parser("init")
    init.add_argument("--root", type=Path, default=Path.cwd())
    for name in ("jest", "playwright", "inventory"):
        init.add_argument(f"--{name}", type=Path, action="append", default=[])
    init.add_argument("--pytest", nargs=2, metavar=("INVOCATION_DIR", "REPORT"), action="append", default=[])
    init.add_argument("--gap", action="append", default=[])
    next_command = commands.add_parser("next")
    record = commands.add_parser("record")
    record.add_argument("results", type=Path)
    for command in (next_command, record):
        command.add_argument("--batch-size", type=int, default=12)
    commands.add_parser("report")
    args = parser.parse_args()
    if args.action in ("next", "record") and args.batch_size < 1:
        parser.error("--batch-size must be positive")

    try:
        if args.action == "init":
            output = initialize(args)
        else:
            state = read_json(args.queue)
            if args.action == "next":
                output = next_batch(state, args.batch_size)
            elif args.action == "record":
                output = record_results(args, state)
            else:
                output = report(state)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(2, f"{error}\n")
    print(json.dumps(output, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
