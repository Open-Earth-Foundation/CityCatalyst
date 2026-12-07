"""Static convention checks for HIAP code (scripts, model config, test markers)."""

from __future__ import annotations

import ast
import re
from pathlib import Path

import pytest

HIAP_ROOT = Path(__file__).resolve().parents[2]
APP_DIR = HIAP_ROOT / "app"
TESTS_DIR = HIAP_ROOT / "tests"

# Runnable modules without a docstring showing how to run them. They predate
# this check; the list must only shrink.
RUNNABLE_WITHOUT_RUN_COMMAND_BASELINE = [
    "app/prioritizer/scripts/validator_action_list_schema.py",
    "app/scripts/add_document_to_vectorstore.py",
    "app/scripts/create_vectorstore.py",
]

# Literal chat model ids in app code, per file. They predate this check; the
# counts must only shrink.
LITERAL_MODEL_ID_BASELINE = {
    "app/plan_creator_bundle/tools/tools.py": 1,
    "app/prioritizer/scripts/update_adaptation_effectiveness.py": 1,
}

CHAT_MODEL_ID = re.compile(r"(gpt-\d[\w.-]*|chatgpt-[\w.-]+|o\d(-[\w.-]+)?|claude-[\w.-]+|gemini-[\w.-]+)")
RUN_COMMAND = re.compile(r"python3? (-m )?\S")
MOCK_WORDS = re.compile(r"\b(patch|monkeypatch|Mock|MagicMock|mocker|respx|responses)\b")
HTTP_CLIENT_CALL = re.compile(r"\b(requests|httpx)\.(get|post|put|patch|delete|request|Session|Client|AsyncClient)\(")


def _relative(path: Path) -> str:
    """Return the path relative to hiap/ in POSIX form."""
    return path.relative_to(HIAP_ROOT).as_posix()


def _app_modules() -> list[Path]:
    """Return every Python file under app/."""
    return sorted(APP_DIR.rglob("*.py"))


def _is_runnable(tree: ast.Module) -> bool:
    """Return True when the module has an `if __name__ == "__main__":` block."""
    for node in tree.body:
        if isinstance(node, ast.If) and isinstance(node.test, ast.Compare):
            names = [node.test.left, *node.test.comparators]
            values = {getattr(item, "id", None) or getattr(item, "value", None) for item in names}
            if {"__name__", "__main__"} <= values:
                return True
    return False


def _check_baseline_list(violations: set[str], baseline: list[str], fix_hint: str) -> None:
    """Fail on new violations and on baseline entries that no longer violate."""
    assert baseline == sorted(baseline), "Keep the baseline sorted."
    new = sorted(violations - set(baseline))
    fixed = sorted(set(baseline) - violations)
    assert not new, f"{fix_hint} Offending files: {new}"
    assert not fixed, f"These files now comply; remove them from the baseline in {_relative(Path(__file__))}: {fixed}"


@pytest.mark.unit
def test_runnable_modules_document_how_to_run() -> None:
    """Every module with a __main__ block has a docstring with a `python ...` run command."""
    violations = set()
    for path in _app_modules():
        tree = ast.parse(path.read_text(encoding="utf-8"))
        if not _is_runnable(tree):
            continue
        docstring = ast.get_docstring(tree) or ""
        if not RUN_COMMAND.search(docstring):
            violations.add(_relative(path))
    _check_baseline_list(
        violations,
        RUNNABLE_WITHOUT_RUN_COMMAND_BASELINE,
        "A runnable module needs a top-level docstring saying what it does, its inputs and "
        "outputs, and a usage line such as `python -m scripts.my_script --flag value`.",
    )


@pytest.mark.unit
def test_cli_inputs_use_argparse() -> None:
    """No module reads sys.argv directly."""
    offenders = []
    for path in _app_modules():
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Attribute) and node.attr == "argv" and getattr(node.value, "id", None) == "sys":
                offenders.append(f"{_relative(path)}:{node.lineno}")
    assert not offenders, (
        "Read command-line inputs with argparse (a parse_args() helper with help text per flag), "
        f"not sys.argv: {offenders}"
    )


@pytest.mark.unit
def test_no_literal_chat_model_ids_in_app_code() -> None:
    """Chat model ids come from env vars, never from string literals in code."""
    counts: dict[str, int] = {}
    locations: list[str] = []
    for path in _app_modules():
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Constant) and isinstance(node.value, str) and CHAT_MODEL_ID.fullmatch(node.value):
                relative = _relative(path)
                counts[relative] = counts.get(relative, 0) + 1
                locations.append(f"{relative}:{node.lineno} {node.value!r}")

    assert list(LITERAL_MODEL_ID_BASELINE) == sorted(LITERAL_MODEL_ID_BASELINE), "Keep the baseline sorted."
    grown = {file: count for file, count in counts.items() if count > LITERAL_MODEL_ID_BASELINE.get(file, 0)}
    assert not grown, (
        "Do not hard-code model ids. Read the model from an env var (e.g. "
        '`os.environ["OPENAI_MODEL_NAME_PLAN_CREATOR"]`), add it to .env.example and the workflows. '
        f"Found: {[loc for loc in locations if loc.split(':')[0] in grown]}"
    )
    shrunk = {file: count for file, count in LITERAL_MODEL_ID_BASELINE.items() if counts.get(file, 0) < count}
    assert not shrunk, (
        f"Literal model ids were removed; lower or delete these entries in LITERAL_MODEL_ID_BASELINE: {shrunk}"
    )


def _external_marked(decorators: list[ast.expr]) -> bool:
    """Return True when a decorator list contains pytest.mark.external."""
    return any("mark.external" in ast.unparse(decorator) for decorator in decorators)


def _module_marked_external(tree: ast.Module) -> bool:
    """Return True when the module sets pytestmark including pytest.mark.external."""
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(getattr(t, "id", None) == "pytestmark" for t in node.targets):
            if "mark.external" in ast.unparse(node.value):
                return True
    return False


def _upstream_client_names(tree: ast.Module) -> set[str]:
    """Return names bound to the Global API service clients (`services.*`) in a test module."""
    names = set()
    for node in tree.body:
        if isinstance(node, ast.ImportFrom) and (node.module or "").split(".")[0] == "services":
            names.update(alias.asname or alias.name for alias in node.names)
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.split(".")[0] == "services":
                    names.add(alias.asname or alias.name.split(".")[0])
    return names


@pytest.mark.unit
def test_tests_calling_live_upstreams_are_marked_external() -> None:
    """A test that calls a real upstream client without mocking it carries @pytest.mark.external."""
    offenders = []
    for path in sorted(TESTS_DIR.rglob("test_*.py")):
        source = path.read_text(encoding="utf-8")
        tree = ast.parse(source)
        if _module_marked_external(tree):
            continue
        clients = _upstream_client_names(tree)
        scopes: list[tuple[ast.AST, list[ast.expr]]] = []
        for node in tree.body:
            if isinstance(node, ast.ClassDef):
                scopes.extend((child, node.decorator_list) for child in node.body)
            else:
                scopes.append((node, []))
        for node, class_decorators in scopes:
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) or not node.name.startswith("test"):
                continue
            segment = ast.get_source_segment(source, node) or ""
            decorators_text = " ".join(ast.unparse(d) for d in node.decorator_list)
            called = {
                getattr(call.func, "id", None) or getattr(getattr(call.func, "value", None), "id", None)
                for call in ast.walk(node)
                if isinstance(call, ast.Call)
            }
            calls_upstream = bool(called & clients) or bool(HTTP_CLIENT_CALL.search(segment))
            mocked = bool(MOCK_WORDS.search(segment) or MOCK_WORDS.search(decorators_text))
            if calls_upstream and not mocked and not _external_marked(node.decorator_list + class_decorators):
                offenders.append(f"{_relative(path)}::{node.name}")
    assert not offenders, (
        "These tests call a live upstream without mocking it. Add @pytest.mark.external so the "
        'default `pytest -m "not external"` run stays offline, or patch the client: '
        f"{offenders}"
    )
