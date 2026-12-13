"""Executable code conventions for the hiap-meed service.

Each test scans source files only (no imports of app code, no network). A
failure message states the rule and the fix. Baselines list sites that predate
a check; they must only shrink, so an entry that no longer violates fails too.
"""

from __future__ import annotations

import ast
import re
from collections.abc import Iterator
from pathlib import Path

SERVICE_ROOT = Path(__file__).resolve().parents[2]
APP_DIR = SERVICE_ROOT / "app"
TEST_FILE = "tests/unit/agent_conventions.py"


def _relative(path: Path) -> str:
    return path.relative_to(SERVICE_ROOT).as_posix()


def _app_python_files() -> list[Path]:
    return sorted(
        path for path in APP_DIR.rglob("*.py") if "__pycache__" not in path.parts
    )


def _parse(path: Path) -> ast.Module:
    # utf-8-sig: tolerate a byte-order mark, which plain ast.parse rejects.
    return ast.parse(path.read_text(encoding="utf-8-sig"), filename=str(path))


def _matches(relative_path: str, *globs: str) -> bool:
    return any(Path(relative_path).match(glob) for glob in globs)


def _docstring_nodes(tree: ast.Module) -> set[int]:
    """Return ids of the Constant nodes that are module/class/function docstrings."""
    ids: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(
            node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)
        ):
            body = node.body
            if (
                body
                and isinstance(body[0], ast.Expr)
                and isinstance(body[0].value, ast.Constant)
                and isinstance(body[0].value.value, str)
            ):
                ids.add(id(body[0].value))
    return ids


def _string_constants(tree: ast.Module) -> Iterator[ast.Constant]:
    """Yield string constants (including f-string parts) that are not docstrings."""
    docstrings = _docstring_nodes(tree)
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and id(node) not in docstrings
        ):
            yield node


def _imported_modules(tree: ast.Module) -> Iterator[tuple[int, str]]:
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield node.lineno, alias.name
        elif isinstance(node, ast.ImportFrom) and node.module:
            yield node.lineno, node.module


def _assert_against_baseline(
    found: set[str], baseline: frozenset[str], problem: str, fix: str
) -> None:
    """Fail on violations outside the baseline and on baseline entries that are fixed."""
    new = sorted(found - baseline)
    stale = sorted(baseline - found)
    messages = []
    if new:
        messages.append(f"{problem}:\n  " + "\n  ".join(new) + f"\n{fix}")
    if stale:
        messages.append(
            f"Fixed sites are still baselined in {TEST_FILE}; delete these entries "
            "so the baseline only shrinks:\n  " + "\n  ".join(stale)
        )
    assert not messages, "\n\n".join(messages)


# --- Packages ---------------------------------------------------------------


def test_app_packages_have_docstring_only_init_files() -> None:
    problems = []
    code_dirs = {path.parent for path in _app_python_files()}
    for directory in sorted(code_dirs):
        init_file = directory / "__init__.py"
        if not init_file.exists():
            problems.append(f"{_relative(directory)}/ has no __init__.py")
            continue
        body = _parse(init_file).body
        docstring_only = not body or (
            len(body) == 1
            and isinstance(body[0], ast.Expr)
            and isinstance(body[0].value, ast.Constant)
            and isinstance(body[0].value.value, str)
        )
        if not docstring_only:
            problems.append(f"{_relative(init_file)} contains code")
    assert not problems, (
        "Every code directory under app/ needs an __init__.py that is empty or holds "
        "only a module docstring:\n  " + "\n  ".join(problems) + "\nAdd the missing "
        "file, and move imports or re-exports out: callers import from the defining "
        "module with absolute imports (from app.x.y import z)."
    )


def test_no_module_defines_dunder_all() -> None:
    problems = []
    for path in _app_python_files():
        for node in ast.walk(_parse(path)):
            targets: list[ast.expr] = []
            if isinstance(node, ast.Assign):
                targets = node.targets
            elif isinstance(node, (ast.AnnAssign, ast.AugAssign)):
                targets = [node.target]
            if any(isinstance(t, ast.Name) and t.id == "__all__" for t in targets):
                problems.append(f"{_relative(path)}:{node.lineno}")
    assert not problems, (
        "Modules under app/ must not define __all__:\n  " + "\n  ".join(problems)
        + "\nDelete the export list; callers import the names they need explicitly."
    )


# --- Docstrings and logging ---------------------------------------------------

# Private or nested definitions without a docstring. They predate this check
# and must not grow. Public ones are covered by ruff (D1xx).
PRIVATE_DOCSTRING_BASELINE = frozenset(
    {
        "app/config/llm_settings.py::_resolve_llm_config_path",
        "app/services/openrouter_jev_client.py::OpenRouterJevClient._headers",
    }
)


def test_private_and_nested_definitions_have_docstrings() -> None:
    found: set[str] = set()

    def visit(node: ast.AST, path: str, prefix: str, nested: bool) -> None:
        for child in ast.iter_child_nodes(node):
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                name = f"{prefix}{child.name}"
                is_private = child.name.startswith("_") and not child.name.endswith("__")
                if (is_private or nested) and ast.get_docstring(child) is None:
                    found.add(f"{path}::{name}")
                is_function = not isinstance(child, ast.ClassDef)
                visit(child, path, f"{name}.", nested or is_function)
            else:
                visit(child, path, prefix, nested)

    for path in _app_python_files():
        visit(_parse(path), _relative(path), "", False)
    _assert_against_baseline(
        found,
        PRIVATE_DOCSTRING_BASELINE,
        "Private and nested functions/classes under app/ need a docstring",
        "Add a docstring: one line for trivial helpers; otherwise describe inputs, "
        "return value, side effects and non-obvious exceptions.",
    )


# Uses a literal logger name so `python -m app.main` keeps the "app.main" name.
LOGGER_NAME_BASELINE = frozenset({"app/main.py:28"})
# The logging configuration module configures the shared "app" parent logger.
LOGGING_CONFIG_MODULE = "app/utils/logging_config.py"


def test_loggers_are_module_level_named_after_the_module() -> None:
    found: set[str] = set()
    for path in _app_python_files():
        relative_path = _relative(path)
        if relative_path == LOGGING_CONFIG_MODULE:
            continue
        tree = _parse(path)
        module_level_ok: set[int] = set()
        for statement in tree.body:
            if (
                isinstance(statement, ast.Assign)
                and [getattr(t, "id", None) for t in statement.targets] == ["logger"]
                and isinstance(statement.value, ast.Call)
                and len(statement.value.args) == 1
                and isinstance(statement.value.args[0], ast.Name)
                and statement.value.args[0].id == "__name__"
            ):
                module_level_ok.add(id(statement.value))
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr == "getLogger"
                and id(node) not in module_level_ok
            ):
                found.add(f"{relative_path}:{node.lineno}")
    _assert_against_baseline(
        found,
        LOGGER_NAME_BASELINE,
        "getLogger is called somewhere other than a module-level "
        "`logger = logging.getLogger(__name__)`",
        "Define `logger = logging.getLogger(__name__)` once at module top level and "
        "use it; logging is configured only in app/utils/logging_config.py.",
    )


# --- Runnable scripts ---------------------------------------------------------

SCRIPT_GLOBS = ("app/scripts/*.py", "app/modules/*/scripts/*.py")
SCRIPT_DOCSTRING_SECTIONS = ("Brief:", "Inputs:", "Outputs:", "Usage")
# Top-level constants in scripts may only call these (no work at import time).
IMPORT_TIME_SAFE_CALLS = frozenset(
    {"Path", "frozenset", "set", "tuple", "dict", "list", "re", "logging"}
)


def _is_main_guard(node: ast.stmt) -> bool:
    return (
        isinstance(node, ast.If)
        and isinstance(node.test, ast.Compare)
        and isinstance(node.test.left, ast.Name)
        and node.test.left.id == "__name__"
        and len(node.test.comparators) == 1
        and isinstance(node.test.comparators[0], ast.Constant)
        and node.test.comparators[0].value == "__main__"
    )


def _call_root_name(func: ast.expr) -> str | None:
    """Return the first name of a call chain such as Path(x).resolve().parents."""
    while True:
        if isinstance(func, ast.Name):
            return func.id
        if isinstance(func, (ast.Attribute, ast.Subscript)):
            func = func.value
        elif isinstance(func, ast.Call):
            func = func.func
        else:
            return None


def _import_time_problems(tree: ast.Module) -> list[str]:
    problems = []
    for index, statement in enumerate(tree.body):
        line = statement.lineno
        if index == 0 and isinstance(statement, ast.Expr):
            continue
        if isinstance(
            statement,
            (ast.Import, ast.ImportFrom, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef),
        ) or _is_main_guard(statement):
            continue
        if isinstance(statement, (ast.Assign, ast.AnnAssign)):
            targets = (
                statement.targets if isinstance(statement, ast.Assign) else [statement.target]
            )
            names_ok = all(
                isinstance(t, ast.Name) and (t.id.isupper() or t.id == "logger")
                for t in targets
            )
            value = statement.value
            calls = [n for n in ast.walk(value) if isinstance(n, ast.Call)] if value else []
            calls_ok = all(_call_root_name(c.func) in IMPORT_TIME_SAFE_CALLS for c in calls)
            if names_ok and calls_ok:
                continue
        problems.append(f"top-level statement at line {line} runs at import time")
    return problems


def test_runnable_scripts_follow_the_script_contract() -> None:
    scripts = [
        path
        for path in _app_python_files()
        if _matches(_relative(path), *SCRIPT_GLOBS)
        and any(_is_main_guard(node) for node in _parse(path).body)
    ]
    assert scripts, "No runnable scripts found; update SCRIPT_GLOBS if scripts moved."
    problems = []
    for path in scripts:
        tree = _parse(path)
        relative_path = _relative(path)
        docstring = ast.get_docstring(tree) or ""
        for section in SCRIPT_DOCSTRING_SECTIONS:
            if not re.search(rf"^{re.escape(section)}", docstring, re.MULTILINE):
                problems.append(f"{relative_path}: module docstring lacks a `{section}` section")
        if "argparse" not in {name for _, name in _imported_modules(tree)}:
            problems.append(f"{relative_path}: does not import argparse")
        if not any(
            isinstance(node, ast.FunctionDef) and node.name == "main" for node in tree.body
        ):
            problems.append(f"{relative_path}: has no top-level main() function")
        problems.extend(f"{relative_path}: {p}" for p in _import_time_problems(tree))
    assert not problems, (
        "Runnable scripts (files with an `if __name__ == \"__main__\":` guard under "
        "app/scripts or app/modules/*/scripts) break the script contract:\n  "
        + "\n  ".join(problems)
        + "\nGive the module a docstring with Brief:, Inputs: (CLI args, files, env "
        "vars), Outputs: and Usage (python -m ...) sections, parse arguments with "
        "argparse, do the work in main(), and keep top level to imports, definitions, "
        "UPPER_CASE constants, `logger` and the __main__ guard."
    )


# --- Configuration ------------------------------------------------------------

MODEL_ID_PATTERN = re.compile(
    r"^(gpt-|chatgpt-|claude-|gemini-|text-embedding-|o[1-9](-|$)|"
    r"(openai|anthropic|google|meta-llama|mistralai|deepseek|x-ai|qwen|cohere|"
    r"moonshotai|openrouter|typesafe)/)",
    re.IGNORECASE,
)
# Fallback model id duplicated from llm_config.yaml; predates the check.
MODEL_LITERAL_BASELINE = frozenset(
    {"app/services/openrouter_jev_client.py: 'typesafe/jev-1.13'"}
)


def test_model_ids_live_only_in_config() -> None:
    found: set[str] = set()
    for path in _app_python_files():
        relative_path = _relative(path)
        if relative_path.startswith("app/config/"):
            continue
        for node in _string_constants(_parse(path)):
            if MODEL_ID_PATTERN.match(node.value.strip()):
                found.add(f"{relative_path}: {node.value.strip()!r}")
    _assert_against_baseline(
        found,
        MODEL_LITERAL_BASELINE,
        "Model or provider ids are hard-coded outside app/config",
        "Add the model to llm_config.yaml (typed in app/config/llm_settings.py) and "
        "read it through get_llm_settings() or a getter in the module's llm_config.py.",
    )


ENV_EXAMPLE_LINE = re.compile(r"^\s*#?\s*([A-Z][A-Z0-9_]*)=", re.MULTILINE)


def _is_os_environ(node: ast.expr) -> bool:
    return (
        isinstance(node, ast.Attribute)
        and node.attr == "environ"
        and isinstance(node.value, ast.Name)
        and node.value.id == "os"
    )


def _env_name_args(tree: ast.Module) -> Iterator[tuple[ast.AST, ast.expr]]:
    """Yield (call site, name expression) for every environment read."""
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and node.args:
            func = node.func
            is_getenv = (
                isinstance(func, ast.Attribute)
                and func.attr == "getenv"
                and isinstance(func.value, ast.Name)
                and func.value.id == "os"
            )
            is_environ_get = (
                isinstance(func, ast.Attribute)
                and func.attr == "get"
                and _is_os_environ(func.value)
            )
            if is_getenv or is_environ_get:
                yield node, node.args[0]
        elif (
            isinstance(node, ast.Subscript)
            and isinstance(node.ctx, ast.Load)
            and _is_os_environ(node.value)
        ):
            yield node, node.slice


def _env_var_names_read_by_app() -> tuple[set[str], list[str]]:
    """Return env var names read under app/ and reads that could not be resolved.

    A read through a function parameter (for example a helper taking
    `env_var_name`) is resolved from string literals passed to that helper.
    """
    names: set[str] = set()
    unresolved: list[str] = []
    trees = {_relative(path): _parse(path) for path in _app_python_files()}
    for relative_path, tree in trees.items():
        parents = {
            child: parent for parent in ast.walk(tree) for child in ast.iter_child_nodes(parent)
        }
        for site, name_expr in _env_name_args(tree):
            if isinstance(name_expr, ast.Constant) and isinstance(name_expr.value, str):
                names.add(name_expr.value)
                continue
            function = parents.get(site)
            while function is not None and not isinstance(
                function, (ast.FunctionDef, ast.AsyncFunctionDef)
            ):
                function = parents.get(function)
            literals = (
                [
                    call.args[0].value
                    for other in trees.values()
                    for call in ast.walk(other)
                    if isinstance(call, ast.Call)
                    and getattr(call.func, "id", getattr(call.func, "attr", None))
                    == function.name
                    and call.args
                    and isinstance(call.args[0], ast.Constant)
                    and isinstance(call.args[0].value, str)
                ]
                if function is not None
                and isinstance(name_expr, ast.Name)
                and name_expr.id in {a.arg for a in function.args.args}
                else []
            )
            if literals:
                names.update(literals)
            else:
                unresolved.append(f"{relative_path}:{site.lineno}")
    return names, unresolved


def test_env_vars_read_by_app_are_documented_in_env_example() -> None:
    documented = set(
        ENV_EXAMPLE_LINE.findall((SERVICE_ROOT / ".env.example").read_text(encoding="utf-8"))
    )
    names, unresolved = _env_var_names_read_by_app()
    assert not unresolved, (
        "Environment reads whose variable name cannot be determined statically:\n  "
        + "\n  ".join(unresolved)
        + "\nPass the variable name as a string literal (directly or to the helper "
        "that reads it) so it can be checked against .env.example."
    )
    missing = sorted(names - documented)
    assert not missing, (
        "Environment variables read under app/ are missing from .env.example:\n  "
        + "\n  ".join(missing)
        + "\nAdd each as `NAME=` with a safe example value (never a real secret), "
        "commented out (`# NAME=`) when optional, with a one-line comment on what it controls."
    )


# --- Dependency boundaries ------------------------------------------------------

MLFLOW_MODULE = "app/utils/mlflow_logging.py"


def test_only_the_mlflow_helper_imports_mlflow() -> None:
    problems = [
        f"{_relative(path)}:{line}"
        for path in _app_python_files()
        if _relative(path) != MLFLOW_MODULE
        for line, module in _imported_modules(_parse(path))
        if module.split(".")[0] == "mlflow"
    ]
    assert not problems, (
        "mlflow is imported outside app/utils/mlflow_logging.py:\n  "
        + "\n  ".join(problems)
        + "\nAdd or reuse a fail-open helper in app/utils/mlflow_logging.py and call "
        "that instead, so tracking errors never break request handling."
    )


NETWORK_CLIENT_PACKAGES = frozenset({"httpx", "boto3", "botocore", "openai", "requests"})
NETWORK_CLIENT_ALLOWED_GLOBS = (
    "app/services/*.py",
    "app/services/**/*.py",
    "app/modules/*/services/*.py",
    "app/modules/*/services/**/*.py",
    *SCRIPT_GLOBS,
)


def test_network_clients_are_imported_only_from_services_and_scripts() -> None:
    problems = [
        f"{_relative(path)}:{line} imports {module}"
        for path in _app_python_files()
        if not _matches(_relative(path), *NETWORK_CLIENT_ALLOWED_GLOBS)
        for line, module in _imported_modules(_parse(path))
        if module.split(".")[0] in NETWORK_CLIENT_PACKAGES
    ]
    assert not problems, (
        "HTTP/S3/LLM client libraries are imported outside a services package:\n  "
        + "\n  ".join(problems)
        + "\nPut the external call in app/services/ (shared) or "
        "app/modules/<module>/services/ (module-local) and import that function."
    )


# A path literal ("/v1/...", as in a request URL) or a URL whose path is /v1/;
# upstream Global API paths are /api/v1/ and prose mentions are not matched.
OWN_ROUTE_PATTERN = re.compile(r"^/v1/|^https?://\S*(?<!/api)/v1/")
LOCAL_URL_PATTERN = re.compile(r"https?://(localhost|127\.0\.0\.1|0\.0\.0\.0)\b")
ROUTE_MODULE_GLOBS = ("app/main.py", "app/modules/*/api.py")


def test_internal_code_does_not_call_own_http_routes() -> None:
    problems = []
    for path in _app_python_files():
        relative_path = _relative(path)
        if _matches(relative_path, *ROUTE_MODULE_GLOBS):
            continue
        for node in _string_constants(_parse(path)):
            if OWN_ROUTE_PATTERN.search(node.value) or LOCAL_URL_PATTERN.search(node.value):
                problems.append(f"{relative_path}:{node.lineno}: {node.value!r}")
    assert not problems, (
        "Service code references this service's own /v1/ routes or a localhost URL:\n  "
        + "\n  ".join(problems)
        + "\nCall the Python function behind the route instead of going over HTTP; "
        "route paths belong only in app/main.py and app/modules/*/api.py."
    )


# --- Prompts --------------------------------------------------------------------

PROMPT_GLOBS = ("app/prompts/*.md", "app/modules/*/prompts/*.md")
PROMPT_BLOCKS = ("role", "task", "input", "output")
# System fragment with only <role>/<task>; predates the check.
PROMPT_BLOCK_BASELINE = frozenset(
    {"app/modules/prioritizer/prompts/co_benefit_mapping_system.md"}
)


def test_prompt_files_use_role_task_input_output_blocks() -> None:
    prompt_files = sorted(
        path
        for glob in PROMPT_GLOBS
        for path in SERVICE_ROOT.glob(glob)
    )
    assert prompt_files, "No prompt files found; update PROMPT_GLOBS if prompts moved."
    found: set[str] = set()
    details = []
    for path in prompt_files:
        text = path.read_text(encoding="utf-8")
        positions = []
        problem = None
        for block in PROMPT_BLOCKS:
            opening = re.search(rf"^\s*<{block}>\s*$", text, re.MULTILINE)
            closing = re.search(rf"^\s*</{block}>\s*$", text, re.MULTILINE)
            if opening is None or closing is None or closing.start() < opening.start():
                problem = f"missing a <{block}>...</{block}> block on their own lines"
                break
            positions.append((opening.start(), closing.start()))
        if problem is None and any(
            later[0] < earlier[1] for earlier, later in zip(positions, positions[1:])
        ):
            problem = "blocks are not in role, task, input, output order"
        if problem:
            found.add(_relative(path))
            if _relative(path) not in PROMPT_BLOCK_BASELINE:
                details.append(f"{_relative(path)}: {problem}")
    _assert_against_baseline(
        found,
        PROMPT_BLOCK_BASELINE,
        "Prompt files must contain <role>, <task>, <input> and <output> blocks, in "
        "that order, each tag on its own line (" + "; ".join(details) + ")",
        "Wrap the prompt in those blocks; describe in <output> the exact fields of "
        "the Pydantic model the response is parsed into.",
    )
