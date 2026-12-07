#!/usr/bin/env python3
"""Ratchet for ruff: existing violations are baselined, new ones fail.

Brief: runs `ruff check` in a service directory and compares the number of
violations per (file, rule) with the committed baseline. Any count above the
baseline fails. A count below the baseline also fails until the baseline is
refreshed, so fixed violations cannot come back.

Inputs:
  service_dir       directory holding ruff.toml and ruff-baseline.json
  --update          rewrite ruff-baseline.json from the current state
  RUFF_VERSION      env var overriding the pinned ruff version

Outputs: exit code 0 (matches baseline) or 1; findings on stdout;
  ruff-baseline.json when --update is given.

Usage (from the repository root):
  python tools/ruff_ratchet.py hiap-meed
  python tools/ruff_ratchet.py hiap-meed --update
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from collections import Counter
from pathlib import Path

# One pinned version for every service, so local runs and CI agree.
PINNED_RUFF_VERSION = "0.17.6"
BASELINE_FILE_NAME = "ruff-baseline.json"


def parse_args() -> argparse.Namespace:
    """Parse command-line arguments."""
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("service_dir", type=Path)
    parser.add_argument("--update", action="store_true")
    return parser.parse_args()


def run_ruff(service_dir: Path) -> list[dict]:
    """Run ruff in the service directory and return its JSON findings."""
    version = os.environ.get("RUFF_VERSION", PINNED_RUFF_VERSION)
    command = ["uvx", f"ruff@{version}", "check", "--output-format", "json", "--no-cache", "."]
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


def main() -> None:
    """Compare ruff findings with the baseline, or rewrite the baseline."""
    args = parse_args()
    service_dir: Path = args.service_dir
    baseline_path = service_dir / BASELINE_FILE_NAME
    findings = run_ruff(service_dir)
    current = count_findings(findings, service_dir)

    if args.update:
        baseline_path.write_text(json.dumps(dict(sorted(current.items())), indent=2) + "\n", encoding="utf-8")
        print(f"Wrote {baseline_path} ({sum(current.values())} baselined violations).")
        return

    baseline: dict[str, int] = json.loads(baseline_path.read_text(encoding="utf-8")) if baseline_path.exists() else {}
    grown = {key: count for key, count in current.items() if count > baseline.get(key, 0)}
    shrunk = {key: count for key, count in baseline.items() if current.get(key, 0) < count}

    if grown:
        print("New ruff violations (fix them; do not add them to the baseline):")
        root = service_dir.resolve()
        for finding in findings:
            relative_path = Path(finding["filename"]).resolve().relative_to(root).as_posix()
            if f"{relative_path}::{finding['code']}" in grown:
                row = finding["location"]["row"]
                print(f"  {relative_path}:{row}: {finding['code']} {finding['message']}")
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
