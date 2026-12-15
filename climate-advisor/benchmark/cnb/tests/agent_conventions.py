"""Static boundaries of the benchmark package (no model calls, no network)."""

from __future__ import annotations

import ast
from importlib.util import resolve_name
from pathlib import Path

import pytest
import yaml

BENCHMARK_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = BENCHMARK_ROOT.parents[1]
LIVE_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "cnb-benchmark-live.yml"


def _imported_modules(path: Path) -> set[str]:
    modules: set[str] = set()
    package = ".".join(path.parent.relative_to(BENCHMARK_ROOT.parent).parts)
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            modules.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            imported = "." * node.level + (node.module or "")
            module = resolve_name(imported, package) if node.level else imported
            modules.add(module)
            modules.update(f"{module}.{alias.name}" for alias in node.names)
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


@pytest.mark.parametrize(
    ("source", "expected"),
    [
        ("import benchmark.cnb.engine", "benchmark.cnb.engine"),
        ("from benchmark import cnb", "benchmark.cnb"),
        ("from benchmark import cnb as suite", "benchmark.cnb"),
        ("from .. import cnb", "benchmark.cnb"),
        ("from ..cnb import engine", "benchmark.cnb.engine"),
        ("from . import helper", "benchmark.utils.helper"),
    ],
)
def test_import_resolution_includes_imported_symbols(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, source: str, expected: str
) -> None:
    """Resolve aliased and relative from-imports before checking suite boundaries."""
    benchmark = tmp_path / "benchmark"
    utils = benchmark / "utils"
    utils.mkdir(parents=True)
    path = utils / "helper.py"
    path.write_text(source, encoding="utf-8")
    monkeypatch.setitem(_imported_modules.__globals__, "BENCHMARK_ROOT", benchmark)
    assert expected in _imported_modules(path)


@pytest.mark.parametrize("source", ["from .. import cnb", "from benchmark import cnb"])
def test_boundary_rejects_from_import_bypasses(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, source: str
) -> None:
    """Both from-import forms must fail the actual shared-utility guard."""
    benchmark = tmp_path / "benchmark"
    utils = benchmark / "utils"
    utils.mkdir(parents=True)
    (utils / "helper.py").write_text(source, encoding="utf-8")
    monkeypatch.setitem(
        test_benchmark_utils_never_imports_cnb.__globals__, "BENCHMARK_ROOT", benchmark
    )
    with pytest.raises(AssertionError, match="must not depend on the CNB"):
        test_benchmark_utils_never_imports_cnb()
