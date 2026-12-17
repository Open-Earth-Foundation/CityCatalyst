"""Static conventions for the Climate Advisor tree (no DB, network or keys).

Each failure message says what to do instead. Baselines list sites that
predate a check; they must only shrink, so an entry that no longer violates
fails until it is removed.
"""

from __future__ import annotations

import ast
import re
import subprocess
import tomllib
from functools import cache
from pathlib import Path

import pytest
import yaml

CA_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = CA_ROOT.parent
APP_DIR = "service/app"
APP_CONFIG_DIR = "service/app/config"

SCRIPT_DIRS = frozenset(
    {
        "benchmark/cnb/scripts",
        "scripts",
        "scripts/cnb",
        "service/scripts",
        "vector_db",
    }
)
ALEMBIC_VERSION_DIRS = frozenset(
    {"service/migrations/versions", "service/cnb_migrations/versions"}
)
LOGGING_SETUP_MODULE = "service/app/main.py"

# Predate the checks below and must not grow.
SCRIPT_LOCATION_BASELINE = frozenset({"service/migrate.py"})
SCRIPT_ARGPARSE_BASELINE = frozenset({"service/migrate.py"})
MISSING_INIT_BASELINE = frozenset({"service/migrations", "vector_db"})
NON_EMPTY_INIT_BASELINE = frozenset(
    {
        "benchmark/__init__.py",
        "service/app/__init__.py",
        "service/app/config/__init__.py",
        "service/app/db/__init__.py",
        "service/app/middleware/__init__.py",
        "service/app/models/__init__.py",
        "service/app/routes/__init__.py",
        "service/app/services/__init__.py",
        "service/app/utils/__init__.py",
    }
)
DUNDER_ALL_BASELINE = frozenset(
    {
        "service/app/__init__.py",
        "service/app/config/__init__.py",
        "service/app/db/__init__.py",
        "service/app/middleware/__init__.py",
        "service/app/models/__init__.py",
        "service/app/routes/__init__.py",
        "service/app/services/__init__.py",
        "service/app/utils/__init__.py",
    }
)
# (file, data key) pairs; values are never copied here. These ConfigMaps hold
# database credentials in plain text and predate the check.
CONFIGMAP_CREDENTIAL_BASELINE = frozenset(
    {
        ("k8s/db-configmap-dev.yml", "CA_DATABASE_URL"),
        ("k8s/db-configmap-dev.yml", "CNB_DATABASE_URL"),
        ("k8s/db-configmap-dev.yml", "DB_PASSWORD"),
        ("k8s/db-configmap-dev.yml", "DB_URL"),
        ("k8s/db-configmap-prod.yml", "CA_DATABASE_URL"),
        ("k8s/db-configmap-prod.yml", "CNB_DATABASE_URL"),
        ("k8s/db-configmap-prod.yml", "DB_PASSWORD"),
        ("k8s/db-configmap-prod.yml", "DB_URL"),
        ("k8s/db-configmap-test.yml", "CA_DATABASE_URL"),
        ("k8s/db-configmap-test.yml", "CNB_DATABASE_URL"),
        ("k8s/db-configmap-test.yml", "DB_PASSWORD"),
        ("k8s/db-configmap-test.yml", "DB_URL"),
    }
)

MODEL_NAME_PATTERN = re.compile(
    r"(?:[a-z0-9-]+/)?"
    r"(?:gpt-\d[\w.-]*|o[1-9](?:-mini|-pro)?|claude-[\w.-]+|gemini-[\w.-]+"
    r"|text-embedding-[\w.-]+|llama-?\d[\w.-]*|mistral-[\w.-]+|deepseek-[\w.-]+)"
)
DSN_WITH_CREDENTIALS = re.compile(r"^[a-z][a-z0-9+]*://[^:/@\s]+:[^@\s]+@")
SECRET_KEY_NAME = re.compile(r"PASSWORD|SECRET|TOKEN|API_KEY")
# Settings CityCatalyst's own Sequelize database connection is configured with.
CC_DATABASE_SETTINGS = (
    "DATABASE_HOST",
    "DATABASE_NAME",
    "DATABASE_USER",
    "DATABASE_PASSWORD",
)
SQL_WRITE_TARGET = re.compile(
    r"\b(?:INSERT\s+INTO|(?<!DO\s)UPDATE|DELETE\s+FROM)\s+\"?([A-Za-z_][\w.]*)\"?"
)


@cache
def python_files() -> tuple[str, ...]:
    """Tracked and new (not ignored) .py files, relative to climate-advisor/."""
    listed = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "*.py"],
        cwd=CA_ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split()
    return tuple(sorted(path for path in listed if (CA_ROOT / path).is_file()))


@cache
def parse(path: str) -> ast.Module:
    return ast.parse((CA_ROOT / path).read_text(encoding="utf-8"), filename=path)


def is_test_file(path: str) -> bool:
    return "tests" in Path(path).parts


def under(path: str, directory: str) -> bool:
    return path.startswith(f"{directory}/")


def has_main_guard(tree: ast.Module) -> bool:
    for node in tree.body:
        if isinstance(node, ast.If) and isinstance(node.test, ast.Compare):
            names = {ast.unparse(node.test.left)} | {
                ast.unparse(item) for item in node.test.comparators
            }
            if {"__name__", "'__main__'"} <= names:
                return True
    return False


def runnable_scripts() -> list[str]:
    return [
        path
        for path in python_files()
        if not is_test_file(path) and has_main_guard(parse(path))
    ]


def imported_modules(tree: ast.Module) -> set[str]:
    modules: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            modules.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            modules.add(node.module)
    return modules


def string_constants(tree: ast.Module) -> list[ast.Constant]:
    return [
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant) and isinstance(node.value, str)
    ]


def assert_baseline_still_needed(baseline: frozenset, violations: set) -> None:
    fixed = sorted(baseline - violations)
    assert not fixed, (
        f"These baseline entries no longer violate; remove them from the "
        f"baseline in {Path(__file__).name} so they cannot regress: {fixed}"
    )


def test_runnable_scripts_have_module_docstring() -> None:
    missing = [p for p in runnable_scripts() if not ast.get_docstring(parse(p))]
    assert not missing, (
        f"Scripts with a __main__ guard need a module docstring stating purpose, "
        f"inputs, outputs and usage: {missing}"
    )


def test_runnable_scripts_parse_cli_input_with_argparse() -> None:
    violations = set()
    for path in runnable_scripts():
        tree = parse(path)
        reads_argv = any(ast.unparse(n) == "sys.argv" for n in ast.walk(tree))
        if reads_argv and "argparse" not in imported_modules(tree):
            violations.add(path)
    new = sorted(violations - SCRIPT_ARGPARSE_BASELINE)
    assert not new, (
        f"Scripts read command-line input with argparse, not sys.argv: {new}"
    )
    assert_baseline_still_needed(SCRIPT_ARGPARSE_BASELINE, violations)


def test_runnable_scripts_live_in_script_directories() -> None:
    violations = {
        path
        for path in runnable_scripts()
        if Path(path).parent.as_posix() not in SCRIPT_DIRS
    }
    new = sorted(violations - SCRIPT_LOCATION_BASELINE)
    assert not new, (
        f"Put runnable scripts in one of {sorted(SCRIPT_DIRS)} (service code "
        f"belongs in service/app without a __main__ guard): {new}"
    )
    assert_baseline_still_needed(SCRIPT_LOCATION_BASELINE, violations)


def test_every_code_directory_has_init() -> None:
    directories = {
        Path(path).parent.as_posix()
        for path in python_files()
        if Path(path).parent.as_posix() not in (".", *ALEMBIC_VERSION_DIRS)
    }
    violations = {d for d in directories if not (CA_ROOT / d / "__init__.py").is_file()}
    new = sorted(violations - MISSING_INIT_BASELINE)
    assert not new, f"Add an empty __init__.py to each code directory: {new}"
    assert_baseline_still_needed(MISSING_INIT_BASELINE, violations)


def test_init_files_are_empty_or_docstring_only() -> None:
    violations = set()
    for path in python_files():
        if Path(path).name != "__init__.py":
            continue
        body = parse(path).body
        if body and ast.get_docstring(parse(path)) is not None:
            body = body[1:]
        if body:
            violations.add(path)
    new = sorted(violations - NON_EMPTY_INIT_BASELINE)
    assert not new, (
        f"Keep __init__.py empty or docstring-only; import from the defining "
        f"module instead of re-exporting from the package: {new}"
    )
    assert_baseline_still_needed(NON_EMPTY_INIT_BASELINE, violations)


def test_no_module_assigns_dunder_all() -> None:
    violations = set()
    for path in python_files():
        for node in parse(path).body:
            targets = (
                node.targets
                if isinstance(node, ast.Assign)
                else [node.target]
                if isinstance(node, (ast.AnnAssign, ast.AugAssign))
                else []
            )
            if any(isinstance(t, ast.Name) and t.id == "__all__" for t in targets):
                violations.add(path)
    new = sorted(violations - DUNDER_ALL_BASELINE)
    assert not new, (
        f"Do not define __all__; callers import names from the defining module: "
        f"{new}"
    )
    assert_baseline_still_needed(DUNDER_ALL_BASELINE, violations)


def test_service_app_does_not_configure_logging() -> None:
    offenders = [
        f"{path}:{node.lineno}"
        for path in python_files()
        if under(path, APP_DIR) and path != LOGGING_SETUP_MODULE
        for node in ast.walk(parse(path))
        if isinstance(node, ast.Call)
        and ast.unparse(node.func) in ("logging.basicConfig", "basicConfig")
    ]
    assert not offenders, (
        f"Logging is configured once in {LOGGING_SETUP_MODULE}; use "
        f"logger = logging.getLogger(__name__) instead of basicConfig: {offenders}"
    )


def test_service_app_never_imports_benchmark() -> None:
    offenders = [
        path
        for path in python_files()
        if under(path, APP_DIR)
        and any(m.split(".")[0] == "benchmark" for m in imported_modules(parse(path)))
    ]
    assert not offenders, (
        f"Production code must not import the benchmark package (it is not in the "
        f"image); move shared code into service/app and import it from there: "
        f"{offenders}"
    )


def test_feature_modules_have_no_model_name_literals() -> None:
    offenders = [
        f"{path}:{node.lineno} {node.value!r}"
        for path in python_files()
        if under(path, APP_DIR) and not under(path, APP_CONFIG_DIR)
        for node in string_constants(parse(path))
        if MODEL_NAME_PATTERN.fullmatch(node.value.strip())
    ]
    assert not offenders, (
        f"Model names belong in llm_config.yaml (models:) and are read through "
        f"app.config settings; do not hard-code them in feature modules: {offenders}"
    )


def test_native_input_capabilities_are_routed_by_prompts() -> None:
    tools_path = "service/app/tools/native_input_catalog_tools.py"
    tree = parse(tools_path)
    assignments = {
        target.id: node.value
        for node in tree.body
        if isinstance(node, (ast.Assign, ast.AnnAssign))
        for target in (node.targets if isinstance(node, ast.Assign) else [node.target])
        if isinstance(target, ast.Name)
    }
    capabilities = [key.value for key in assignments["_CAPABILITY_DEFINITIONS"].keys]
    read_description = assignments["_READ_DESCRIPTION"].value
    # Capabilities that also back a dedicated inventory tool are routed by that
    # tool's name in the prompts, not by the catalog read.
    inventory_tool_actions = {
        node.value
        for node in string_constants(parse("service/app/tools/inventory_context_tools.py"))
    }
    prompts = {
        name: (CA_ROOT / name).read_text(encoding="utf-8")
        for name in ("prompts/tools/default_tool_policy.md", "prompts/chat.md")
    }
    missing = [
        f"{capability} not in {where}"
        for capability in capabilities
        for where, text in [(tools_path + " _READ_DESCRIPTION", read_description)]
        + [
            (name, prompt)
            for name, prompt in prompts.items()
            if capability not in inventory_tool_actions
        ]
        if capability not in text
    ]
    assert not missing, (
        "When adding a NativeInputCatalog capability, describe it in the "
        "native_input_read tool description and route it in both "
        "prompts/tools/default_tool_policy.md and the <routing> section of "
        f"prompts/chat.md: {missing}"
    )


def test_mlflow_mcp_client_is_not_a_runtime_dependency() -> None:
    pyproject = tomllib.loads((CA_ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    offenders = [
        dep
        for dep in pyproject["project"]["dependencies"]
        if re.search(r"\[[^\]]*\bmcp\b[^\]]*\]", dep)
    ]
    assert not offenders, (
        "The MLflow MCP client is an operator tool; run it with "
        "`uv run --with 'mlflow[mcp]==<version>' mlflow mcp` instead of adding it "
        f"to [project].dependencies: {offenders}"
    )


def test_configmaps_hold_no_credentials() -> None:
    violations = set()
    for manifest in sorted((CA_ROOT / "k8s").glob("*.y*ml")):
        relative = manifest.relative_to(CA_ROOT).as_posix()
        for document in yaml.safe_load_all(manifest.read_text(encoding="utf-8")):
            if not isinstance(document, dict) or document.get("kind") != "ConfigMap":
                continue
            for key, value in (document.get("data") or {}).items():
                if SECRET_KEY_NAME.search(key) or DSN_WITH_CREDENTIALS.match(
                    str(value)
                ):
                    violations.add((relative, key))
    new = sorted(violations - CONFIGMAP_CREDENTIAL_BASELINE)
    assert not new, (
        "ConfigMaps are not secret: put passwords and DSNs with credentials in a "
        "Kubernetes Secret (reconciled from GitHub secrets) and reference it with "
        f"secretRef/secretKeyRef: {new}"
    )
    assert_baseline_still_needed(CONFIGMAP_CREDENTIAL_BASELINE, violations)


@cache
def ca_migration_tables() -> frozenset[str]:
    tables: set[str] = set()
    for directory in ALEMBIC_VERSION_DIRS:
        for path in (CA_ROOT / directory).glob("*.py"):
            text = path.read_text(encoding="utf-8")
            tables.update(re.findall(r"create_table\(\s*[\"'](\w+)", text))
            tables.update(
                re.findall(r"CREATE TABLE (?:IF NOT EXISTS )?\"?(\w+)", text, re.I)
            )
    return frozenset(tables)


def test_service_app_writes_only_tables_its_migrations_create() -> None:
    owned = ca_migration_tables()
    offenders = []
    for path in python_files():
        if not under(path, APP_DIR):
            continue
        tree = parse(path)
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Assign)
                and any(ast.unparse(t) == "__tablename__" for t in node.targets)
                and isinstance(node.value, ast.Constant)
                and node.value.value not in owned
            ):
                offenders.append(f"{path}:{node.lineno} model {node.value.value}")
        for node in string_constants(tree):
            for table in SQL_WRITE_TARGET.findall(node.value):
                if table not in owned:
                    offenders.append(f"{path}:{node.lineno} SQL write to {table}")
    assert not offenders, (
        "Climate Advisor writes only tables created by its own Alembic "
        "migrations; change CityCatalyst data through the CityCatalyst API "
        f"client, never its database: {offenders}"
    )


@pytest.mark.parametrize("setting", CC_DATABASE_SETTINGS)
def test_no_module_reads_citycatalyst_database_settings(setting: str) -> None:
    pattern = re.compile(rf"\b{setting}\b")
    offenders = [
        path
        for path in python_files()
        if not is_test_file(path)
        and pattern.search((CA_ROOT / path).read_text(encoding="utf-8"))
    ]
    assert not offenders, (
        f"{setting} configures CityCatalyst's database, which Climate Advisor "
        f"must not connect to; use the CityCatalyst API client: {offenders}"
    )
