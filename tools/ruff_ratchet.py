#!/usr/bin/env python3
"""Ratchet for ruff: existing violations are baselined, new ones fail.

Brief: runs `ruff check` in a service directory and compares the number of
violations per (file, rule) with the committed baseline. Any count above the
baseline fails. A count below the baseline also fails until the baseline is
refreshed, so fixed violations cannot come back.

Inputs:
  service_dir       directory holding ruff.toml and ruff-baseline.json
  --update          rewrite ruff-baseline.json from the current state
  --base REV        also reject JSON and agent_conventions.py *_BASELINE growth
                    relative to a Git revision
  --allow-initial-baseline  allow a first baseline when REV has none
  RUFF_VERSION      env var overriding the pinned ruff version

Outputs: exit code 0 (matches baseline) or 1; findings on stdout;
  ruff-baseline.json when --update is given.

Usage (from the repository root):
  python tools/ruff_ratchet.py hiap-meed
  python tools/ruff_ratchet.py hiap-meed --update
"""

from __future__ import annotations

import argparse
import ast
import json
import os
import subprocess
import sys
from collections import Counter
from pathlib import Path

# One pinned version for every service, so agent runs agree across environments.
PINNED_RUFF_VERSION = "0.17.6"
BASELINE_FILE_NAME = "ruff-baseline.json"


def parse_args() -> argparse.Namespace:
    """Parse command-line arguments."""
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("service_dir", type=Path)
    parser.add_argument("--update", action="store_true")
    parser.add_argument("--base", help="Git revision whose baseline must not grow")
    parser.add_argument(
        "--allow-initial-baseline",
        action="store_true",
        help="Allow baseline creation only when --base has no baseline file",
    )
    return parser.parse_args()


def run_ruff(service_dir: Path) -> list[dict]:
    """Run ruff in the service directory and return its JSON findings."""
    version = os.environ.get("RUFF_VERSION", PINNED_RUFF_VERSION)
    command = [
        "uvx",
        f"ruff@{version}",
        "check",
        "--output-format",
        "json",
        "--no-cache",
        ".",
    ]
    result = subprocess.run(command, cwd=service_dir, capture_output=True, text=True)
    # ruff exits 1 when it finds violations; anything else is a real failure.
    if result.returncode not in (0, 1):
        sys.stderr.write(result.stderr)
        raise SystemExit(f"ruff failed with exit code {result.returncode}")
    return json.loads(result.stdout or "[]")


def count_findings(findings: list[dict], service_dir: Path) -> Counter[str]:
    """Count findings per "relative/path.py::RULE" key."""
    root = service_dir.resolve()
    counts: Counter[str] = Counter()
    for finding in findings:
        relative_path = Path(finding["filename"]).resolve().relative_to(root).as_posix()
        counts[f"{relative_path}::{finding['code']}"] += 1
    return counts


def check_baseline_growth(
    baseline: dict[str, int], service_dir: Path, base: str, allow_initial: bool = False
) -> None:
    """Reject new baseline allowances, allowing an explicit first adoption only."""
    # Verify the revision separately: a missing/invalid ref must never be treated
    # as a repository that has not adopted the ratchet yet.
    subprocess.run(
        ["git", "rev-parse", "--verify", f"{base}^{{commit}}"],
        check=True,
        capture_output=True,
        text=True,
    )
    root = Path(
        subprocess.check_output(
            ["git", "rev-parse", "--show-toplevel"], text=True
        ).strip()
    )
    relative = (service_dir.resolve() / BASELINE_FILE_NAME).relative_to(root).as_posix()
    result = subprocess.run(
        ["git", "show", f"{base}:{relative}"], capture_output=True, text=True
    )
    if result.returncode:
        entries = subprocess.run(
            ["git", "ls-tree", "--name-only", base, "--", relative],
            check=True,
            capture_output=True,
            text=True,
        )
        if entries.stdout.strip():
            raise SystemExit(result.stderr or "Unable to read the base baseline")
        if allow_initial:
            print(f"Allowing first Ruff baseline for {service_dir} (none at {base}).")
            return
        raise SystemExit(
            "The base has no Ruff baseline; initial adoption requires "
            "--allow-initial-baseline."
        )
    previous = json.loads(result.stdout)
    grown = {
        key: count
        for key, count in baseline.items()
        if key not in previous or count > previous[key]
    }
    if grown:
        details = "\n".join(
            f"  {key}: {previous.get(key, 0)} -> {count}"
            for key, count in sorted(grown.items())
        )
        raise SystemExit(
            f"Ruff baseline allowances increased relative to {base}; "
            f"fix violations instead:\n{details}"
        )


def inline_baselines(source: str, label: str) -> dict[str, Counter]:
    """Read only literal module-level *_BASELINE allowances in convention tests."""

    def literal(node: ast.AST):
        if isinstance(node, ast.Call):
            if (
                not isinstance(node.func, ast.Name)
                or node.func.id not in {"sorted", "frozenset", "set"}
                or node.keywords
                or len(node.args) > 1
            ):
                raise ValueError(
                    "only sorted/set/frozenset literal constructors are supported"
                )
            if not node.args:
                if node.func.id == "sorted":
                    raise ValueError("sorted requires a literal collection")
                return set()
            constructor = {"sorted": sorted, "frozenset": frozenset, "set": set}[
                node.func.id
            ]
            return constructor(literal(node.args[0]))
        return ast.literal_eval(node)

    result: dict[str, Counter] = {}
    for statement in ast.parse(source, filename=label).body:
        targets = (
            statement.targets
            if isinstance(statement, ast.Assign)
            else [statement.target]
            if isinstance(statement, ast.AnnAssign)
            else []
        )
        names = [
            target.id
            for target in targets
            if isinstance(target, ast.Name)
            and target.id.isupper()
            and target.id.endswith("_BASELINE")
        ]
        for name in names:
            try:
                value = literal(statement.value)
                if isinstance(value, dict):
                    if any(
                        type(count) is not int or count < 0 for count in value.values()
                    ):
                        raise ValueError(
                            "count baselines require non-negative integer values"
                        )
                    allowances = Counter(value)
                elif isinstance(value, (set, frozenset, list, tuple)):
                    allowances = Counter(set(value))
                else:
                    raise ValueError(
                        "expected a literal set/list/tuple or count dictionary"
                    )
                if name in result:
                    raise ValueError("baseline assigned more than once")
                result[name] = allowances
            except (ValueError, TypeError, SyntaxError) as error:
                raise SystemExit(
                    f"Cannot read static baseline {label}:{name}: {error}"
                ) from error
    return result


def check_inline_baseline_growth(
    service_dir: Path, base: str, allow_initial: bool
) -> None:
    """Keep convention-test exemptions from growing alongside their checker code."""
    root = Path(
        subprocess.check_output(
            ["git", "rev-parse", "--show-toplevel"], text=True
        ).strip()
    )
    for path in sorted(service_dir.rglob("agent_conventions.py")):
        # Installed dependencies are not repository-owned convention tests.
        if any(part in {".venv", "node_modules"} for part in path.parts):
            continue
        relative = path.resolve().relative_to(root).as_posix()
        current = inline_baselines(path.read_text(encoding="utf-8"), relative)
        if not current:
            continue
        previous_source = subprocess.run(
            ["git", "show", f"{base}:{relative}"], text=True, capture_output=True
        )
        if previous_source.returncode:
            entries = subprocess.run(
                ["git", "ls-tree", "--name-only", base, "--", relative],
                check=True,
                capture_output=True,
                text=True,
            )
            if entries.stdout.strip():
                raise SystemExit(
                    previous_source.stderr or f"Cannot read {relative} at {base}"
                )
            previous = {}
        else:
            previous = inline_baselines(previous_source.stdout, f"{base}:{relative}")
        if not previous and allow_initial:
            print(f"Allowing first inline convention baselines for {relative}.")
            continue
        for name, allowances in current.items():
            old = previous.get(name, Counter())
            growth = {
                entry: count
                for entry, count in allowances.items()
                if entry not in old or count > old[entry]
            }
            if growth:
                raise SystemExit(
                    f"Convention baseline {relative}:{name} increased relative to {base}: "
                    f"{growth!r}. Fix violations instead; first adoption requires "
                    "--allow-initial-baseline when the base has no inline baselines."
                )


def main() -> None:
    """Compare ruff findings with the baseline, or rewrite the baseline."""
    args = parse_args()
    service_dir: Path = args.service_dir
    baseline_path = service_dir / BASELINE_FILE_NAME
    findings = run_ruff(service_dir)
    current = count_findings(findings, service_dir)

    baseline: dict[str, int] = (
        json.loads(baseline_path.read_text(encoding="utf-8"))
        if baseline_path.exists()
        else {}
    )
    if args.base:
        check_baseline_growth(
            dict(current) if args.update else baseline,
            service_dir,
            args.base,
            args.allow_initial_baseline,
        )
        check_inline_baseline_growth(
            service_dir, args.base, args.allow_initial_baseline
        )

    if args.update:
        baseline_path.write_text(
            json.dumps(dict(sorted(current.items())), indent=2) + "\n", encoding="utf-8"
        )
        print(f"Wrote {baseline_path} ({sum(current.values())} baselined violations).")
        return

    grown = {
        key: count for key, count in current.items() if count > baseline.get(key, 0)
    }
    shrunk = {
        key: count for key, count in baseline.items() if current.get(key, 0) < count
    }

    if grown:
        print("New ruff violations (fix them; do not add them to the baseline):")
        root = service_dir.resolve()
        for finding in findings:
            relative_path = (
                Path(finding["filename"]).resolve().relative_to(root).as_posix()
            )
            if f"{relative_path}::{finding['code']}" in grown:
                row = finding["location"]["row"]
                print(
                    f"  {relative_path}:{row}: {finding['code']} {finding['message']}"
                )
        for key, count in sorted(grown.items()):
            print(f"  {key}: {count} now, {baseline.get(key, 0)} allowed")
    if shrunk and not grown:
        print("Violations were fixed. Lock that in with:")
        print(f"  python tools/ruff_ratchet.py {service_dir} --update")
    if grown or shrunk:
        raise SystemExit(1)
    print(f"ruff ratchet ok ({sum(current.values())} baselined violations, none new).")


if __name__ == "__main__":
    main()
