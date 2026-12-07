"""Static boundaries of the benchmark package (no model calls, no network)."""

from __future__ import annotations

import ast
from pathlib import Path

import yaml

BENCHMARK_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = BENCHMARK_ROOT.parents[1]
LIVE_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "cnb-benchmark-live.yml"


def _imported_modules(path: Path) -> set[str]:
    modules: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            modules.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            prefix = "." * node.level
            modules.add(prefix + (node.module or ""))
    return modules


def test_benchmark_utils_never_imports_cnb() -> None:
    offenders = [
        f"{path.relative_to(BENCHMARK_ROOT).as_posix()}: {module}"
        for path in sorted((BENCHMARK_ROOT / "utils").rglob("*.py"))
        for module in sorted(_imported_modules(path))
        if module == "benchmark.cnb"
        or module.startswith("benchmark.cnb.")
        or module.lstrip(".").split(".")[0] == "cnb"
    ]
    assert not offenders, (
        "benchmark/utils is shared by every suite and must not depend on the CNB "
        "suite; move the needed code into benchmark/utils or keep it in "
        f"benchmark/cnb: {offenders}"
    )


def _continue_on_error_sites(node: object, where: str) -> list[str]:
    sites: list[str] = []
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "continue-on-error":
                sites.append(where)
            sites.extend(_continue_on_error_sites(value, f"{where}.{key}"))
    elif isinstance(node, list):
        for index, item in enumerate(node):
            sites.extend(_continue_on_error_sites(item, f"{where}[{index}]"))
    return sites


def test_live_benchmark_workflow_never_hides_failures() -> None:
    workflow = yaml.safe_load(LIVE_WORKFLOW.read_text(encoding="utf-8"))
    sites = _continue_on_error_sites(workflow, "workflow")
    assert not sites, (
        "cnb-benchmark-live.yml stays a non-required check instead of using "
        "continue-on-error, so a broken evaluation pipeline stays visible; remove "
        f"continue-on-error at: {sites}"
    )
