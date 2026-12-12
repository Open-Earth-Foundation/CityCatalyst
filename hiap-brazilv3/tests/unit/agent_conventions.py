"""Convention checks: no LLM/MLflow dependencies, camelCase public API fields."""

import re
import tomllib
from pathlib import Path
from typing import Any

import pytest
from packaging.requirements import Requirement

from app.main import app
from app.registry import REGISTRY

SERVICE_ROOT = Path(__file__).parents[2]
FORBIDDEN_DEPENDENCY = re.compile(r"(openai|anthropic|langchain.*|langgraph.*|langsmith|litellm|mlflow.*)")
CAMEL_CASE = re.compile(r"[a-z][a-zA-Z0-9]*")


@pytest.mark.unit
def test_no_llm_or_mlflow_dependencies() -> None:
    """pyproject.toml declares no LLM, LangChain or MLflow packages."""
    pyproject = tomllib.loads((SERVICE_ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    requirements = list(pyproject["project"].get("dependencies", []))
    for group in pyproject.get("dependency-groups", {}).values():
        requirements.extend(item for item in group if isinstance(item, str))
    forbidden = sorted(
        name
        for name in (Requirement(item).name.lower() for item in requirements)
        if FORBIDDEN_DEPENDENCY.fullmatch(name)
    )

    assert forbidden == [], (
        "hiap-brazilv3 is a deterministic scoring service: no LLM, LangChain or MLflow code. "
        f"Remove {forbidden}; LLM explanations and reports belong in hiap-meed."
    )


def _property_names(schema: dict[str, Any], path: str) -> list[tuple[str, str]]:
    """Return (location, name) for every property declared in a JSON schema, recursively."""
    found: list[tuple[str, str]] = []
    for name, sub_schema in schema.get("properties", {}).items():
        found.append((path, name))
        found.extend(_property_names(sub_schema, f"{path}.{name}"))
    for definition_name, definition in schema.get("$defs", {}).items():
        found.extend(_property_names(definition, definition_name))
    return found


@pytest.mark.unit
def test_public_api_fields_are_camel_case() -> None:
    """Every request/response field in the OpenAPI schema and in adapter inputs is camelCase."""
    names = []
    for schema_name, schema in app.openapi()["components"]["schemas"].items():
        names.extend(_property_names(schema, schema_name))
    for key, combination in REGISTRY.items():
        names.extend(_property_names(combination.inputs_model.model_json_schema(by_alias=True), str(key)))
    offenders = sorted(f"{location}.{name}" for location, name in names if not CAMEL_CASE.fullmatch(name))

    assert offenders == [], (
        "Public API fields are camelCase (e.g. `methodologyVersion`, `requestId`). Rename the "
        "field, or keep the Python name and set `Field(alias=...)` with populate_by_name. "
        f"Offending fields: {offenders}"
    )
