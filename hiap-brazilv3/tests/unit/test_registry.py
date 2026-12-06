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


@pytest.mark.unit
@pytest.mark.parametrize(
    ("layer", "other"), [("regions", "methodologies"), ("methodologies", "regions")]
)
def test_registry_joins_independent_layers(layer: str, other: str) -> None:
    """Keep region adapters and methodologies independently importable."""
    root = Path(__file__).parents[2]
    forbidden = f"app.{other}"
    for path in (root / "app" / layer).rglob("*.py"):
        package = ".".join(path.parent.relative_to(root).parts)
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                names = [name.name for name in node.names]
            elif isinstance(node, ast.ImportFrom):
                module = resolve_name("." * node.level + (node.module or ""), package)
                names = [module, *(f"{module}.{name.name}" for name in node.names)]
            else:
                continue
            assert not any(
                n == forbidden or n.startswith(forbidden + ".") for n in names
            ), f"{path}:{node.lineno} imports {forbidden}"
