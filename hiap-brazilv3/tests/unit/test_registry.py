"""Unit tests for the combination registry."""

import ast
from dataclasses import replace
from importlib.util import resolve_name
from pathlib import Path

import pytest

from app.api.errors import unsupported_combination_detail
from app.registry import REGISTRY, UnsupportedCombinationError, resolve


@pytest.mark.unit
@pytest.mark.parametrize("modality", ["mitigation", "adaptation"])
def test_resolve_registered_combination(modality: str) -> None:
    """A registered combination resolves for both modalities."""
    combination, pipeline = resolve("BR", "ccc", "v1", modality)

    assert combination is REGISTRY[("BR", "ccc", "v1")]
    assert callable(pipeline)


@pytest.mark.unit
@pytest.mark.parametrize(
    "key",
    [("XX", "ccc", "v1"), ("BR", "other", "v1"), ("BR", "ccc", "v9")],
)
def test_resolve_unknown_combination_does_not_blame_modality(
    key: tuple[str, str, str],
) -> None:
    """An unknown region, methodology or version never lists the modality in the error."""
    with pytest.raises(UnsupportedCombinationError) as caught:
        resolve(*key, "mitigation")

    assert caught.value.modality_is_reason is False
    detail = unsupported_combination_detail(caught.value, "req-1")
    assert detail["error"]["code"] == "unsupported_combination"
    assert "modality" not in detail["error"]["details"]


@pytest.mark.unit
def test_resolve_missing_modality_reports_modality(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """When the combination exists but lacks the modality, the error lists the modality."""
    original = REGISTRY[("BR", "ccc", "v1")]
    mitigation_only = replace(
        original, pipelines={"mitigation": original.pipelines["mitigation"]}
    )
    monkeypatch.setitem(REGISTRY, ("BR", "ccc", "v1"), mitigation_only)

    with pytest.raises(UnsupportedCombinationError) as caught:
        resolve("BR", "ccc", "v1", "adaptation")

    assert caught.value.modality_is_reason is True
    details = unsupported_combination_detail(caught.value, "req-1")["error"]["details"]
    assert details["modality"] == "adaptation"
    assert details["supportedModalities"] == ["mitigation"]


APP_DIR = Path(__file__).parents[2] / "app"

# Who may import each part of `app/` besides itself. `app/registry.py` is the
# only place where region code and methodology code meet.
IMPORT_RULES: dict[str, tuple[str, ...]] = {
    "app.methodologies": ("app.methodologies", "app.registry"),
    "app.regions": ("app.regions", "app.registry"),
    "app.registry": ("app.api",),
    "app.api": ("app.api", "app.main"),
}


def _module_name(path: Path) -> str:
    """Return the dotted module name of a file under app/ (packages map to their dir)."""
    parts = path.relative_to(APP_DIR.parent).with_suffix("").parts
    return ".".join(parts[:-1] if parts[-1] == "__init__" else parts)


def _imported_modules(path: Path) -> set[str]:
    """Return every `app.*` module a file imports, including `from app import x`."""
    imported: set[str] = set()
    package = ".".join(path.parent.relative_to(APP_DIR.parent).parts)
    tree = ast.parse(path.read_text(encoding="utf-8"))
    modules: dict[str, str] = {}
    loaders = {"__import__"}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            modules.update(
                {alias.asname or alias.name: alias.name for alias in node.names}
            )
        elif isinstance(node, ast.ImportFrom) and node.level == 0:
            for alias in node.names:
                if (node.module, alias.name) in {
                    ("importlib", "import_module"),
                    ("builtins", "__import__"),
                }:
                    loaders.add(alias.asname or alias.name)
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            module = resolve_name("." * node.level + (node.module or ""), package)
            imported.add(module)
            imported.update(f"{module}.{alias.name}" for alias in node.names)
        elif isinstance(node, ast.Call):
            dynamic_loader = isinstance(node.func, ast.Name) and node.func.id in loaders
            if isinstance(node.func, ast.Attribute) and isinstance(
                node.func.value, ast.Name
            ):
                dynamic_loader = (modules.get(node.func.value.id), node.func.attr) in {
                    ("importlib", "import_module"),
                    ("builtins", "__import__"),
                }
            name = (
                node.args[0]
                if node.args
                else next(
                    (
                        keyword.value
                        for keyword in node.keywords
                        if keyword.arg == "name"
                    ),
                    None,
                )
            )
            if (
                dynamic_loader
                and isinstance(name, ast.Constant)
                and isinstance(name.value, str)
            ):
                imported.add(name.value)
    return {name for name in imported if name == "app" or name.startswith("app.")}


def _within(module: str, package: str) -> bool:
    """Return True when `module` is `package` or one of its submodules."""
    return module == package or module.startswith(f"{package}.")


@pytest.mark.unit
def test_layering_registry_is_the_only_bridge() -> None:
    """api reaches methodologies and regions only via the registry, and they never import each other."""
    violations = []
    for path in sorted(APP_DIR.rglob("*.py")):
        importer = _module_name(path)
        for imported in sorted(_imported_modules(path)):
            for package, allowed in IMPORT_RULES.items():
                if not _within(imported, package):
                    continue
                if not any(_within(importer, owner) for owner in allowed):
                    violations.append(f"{importer} imports {imported}")

    assert violations == [], (
        "Layering: api/ calls only app.registry; methodologies/ and regions/ never import each "
        "other, the registry or the API (shared code goes in app/shared/). Wire region data to a "
        "methodology in app/registry.py instead. Violations: " + "; ".join(violations)
    )


@pytest.mark.unit
@pytest.mark.parametrize(
    "source",
    [
        "import importlib; importlib.import_module('app.methodologies.ccc.v1')",
        "import importlib as loader; loader.import_module('app.methodologies.ccc.v1')",
        "from importlib import import_module as load; load('app.methodologies.ccc.v1')",
        "__import__('app.methodologies.ccc.v1')",
        "from builtins import __import__ as load; load('app.methodologies.ccc.v1')",
        "import importlib; importlib.import_module(name='app.methodologies.ccc.v1')",
    ],
)
def test_layering_detects_literal_dynamic_imports(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, source: str
) -> None:
    """Dynamic literal imports cannot let API code bypass the registry boundary."""
    app_dir = tmp_path / "app"
    api_dir = app_dir / "api"
    api_dir.mkdir(parents=True)
    path = api_dir / "probe.py"
    path.write_text(source, encoding="utf-8")
    monkeypatch.setitem(_imported_modules.__globals__, "APP_DIR", app_dir)
    assert "app.methodologies.ccc.v1" in _imported_modules(path)
    with pytest.raises(AssertionError, match="Layering:"):
        test_layering_registry_is_the_only_bridge()
