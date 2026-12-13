"""Convention checks for global-api that need no database.

Each baseline below lists code that predates the check. Baselines must only
shrink: an entry that no longer violates fails the test until it is removed.
"""

import ast
import os
import re
import sys
from functools import lru_cache
from pathlib import Path

GLOBAL_API = Path(__file__).resolve().parents[1]
ROUTES_DIR = GLOBAL_API / "routes"
VERSIONS_DIR = GLOBAL_API / "migrations" / "versions"

KEBAB_SEGMENT = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
SNAKE_NAME = re.compile(r"[a-z][a-z0-9]*(_[a-z0-9]+)*")


def _stale(baseline, violating):
    return sorted(set(baseline) - set(violating))


# --- Route modules ----------------------------------------------------------

# Predate the check; must not grow.
ENDPOINT_SUFFIX_BASELINE = sorted(
    [
        "routes/legacy/catalogue_endpoint.py",
        "routes/legacy/catalogue_last_update_endpoint.py",
        "routes/legacy/city_boundaries_endpoint.py",
        "routes/legacy/citywide_emission_endpoint.py",
        "routes/legacy/emissionfactor_datasource_endpoint.py",
        "routes/legacy/emissionfactor_emissionfactor_datasource_endpoint.py",
        "routes/legacy/emissionfactor_emissionsfactor_endpoint.py",
        "routes/legacy/emissionfactor_methodology_endpoint.py",
        "routes/legacy/emissionfactor_publisher_endpoint.py",
        "routes/legacy/formulainput_datasource_endpoint.py",
        "routes/legacy/formulainput_formulainput_datasource_endpoint.py",
        "routes/legacy/formulainput_formulainput_endpoint.py",
        "routes/legacy/formulainput_methodology_endpoint.py",
        "routes/legacy/formulainput_publisher_endpoint.py",
        "routes/legacy/population_endpoint.py",
        "routes/legacy/region_code_endpoint.py",
    ]
)


def _route_modules():
    return sorted(p for p in ROUTES_DIR.rglob("*.py") if p.name != "__init__.py")


def test_route_modules_have_no_endpoint_suffix():
    violating = [
        p.relative_to(GLOBAL_API).as_posix()
        for p in _route_modules()
        if p.stem.endswith("_endpoint")
    ]
    new = sorted(set(violating) - set(ENDPOINT_SUFFIX_BASELINE))
    assert not new, (
        f"Route modules named *_endpoint.py: {new}. Name the module after the "
        "resource in snake_case without a suffix (e.g. routes/legacy/cities.py)."
    )
    stale = _stale(ENDPOINT_SUFFIX_BASELINE, violating)
    assert not stale, (
        f"{stale} no longer violate; remove them from ENDPOINT_SUFFIX_BASELINE "
        "in tests/agent_conventions.py."
    )


def test_route_modules_define_exactly_one_router():
    wrong = {}
    for path in _route_modules():
        tree = ast.parse(path.read_text(encoding="utf-8"))
        count = sum(
            1
            for node in ast.walk(tree)
            if isinstance(node, ast.Call)
            and (getattr(node.func, "id", None) or getattr(node.func, "attr", None))
            == "APIRouter"
        )
        if count != 1:
            wrong[path.relative_to(GLOBAL_API).as_posix()] = count
    assert not wrong, (
        f"APIRouter() calls per route module: {wrong}. Each routes/ module "
        "defines exactly one `api_router = APIRouter()`; put another resource's "
        "endpoints in its own module and include it in main.py."
    )


# --- URL style ----------------------------------------------------------------

# Predate the check; must not grow.
NON_KEBAB_PATH_BASELINE = sorted(
    [
        "/api/v0/ccra/impactchain_indicators/city/{actor_id}/{scenario_name}",
        "/api/v0/ccra/risk_assessment/city/{actor_id}/{scenario_name}",
        "/api/v0/city_attributes/{locode}",
        "/api/v0/city_context/city/{locode}",
        "/api/v0/climate_actions",
        "/api/v0/emissions_factor/datasource",
        "/api/v0/emissions_factor/emissions_factor",
        "/api/v0/emissions_factor/emissions_factor_datasource",
        "/api/v0/emissions_factor/methodology",
        "/api/v0/emissions_factor/publisher",
        "/api/v0/formula_input/datasource",
        "/api/v0/formula_input/formula_input",
        "/api/v0/formula_input/formulainput_datasource",
        "/api/v0/formula_input/methodology",
        "/api/v0/formula_input/publisher",
        "/api/v0/ghgi/emissions_forecast/{spatial_granularity}/{actor_id}/{forecast_year}",
        "/api/v0/ghgi/notation_key/NO/source/{datasource_name}/{spatial_granularity}/{actor_id}/{gpc_reference_number}/{year}",
    ]
)

# Predate the check; must not grow.
NON_SNAKE_PARAM_PATH_BASELINE = sorted(
    [
        "/api/v0/source/{source_name}/city/{locode}/{year}/{GPC_refno}",
        "/api/v0/source/{source_name}/region/{region_code}/{year}/{GPC_refno}",
    ]
)


@lru_cache(maxsize=1)
def _openapi_paths():
    """Import the app (engine creation does not connect) and return its OpenAPI paths."""
    previous_cwd = Path.cwd()
    previous_env = dict(os.environ)
    if str(GLOBAL_API) not in sys.path:
        sys.path.insert(0, str(GLOBAL_API))
    # main.py reads .env and writes logs/ relative to the working directory.
    os.chdir(GLOBAL_API)
    try:
        if not (GLOBAL_API / ".env").exists():
            for key, value in {
                "PROJECT_NAME": "conventions",
                "DB_NAME": "unused",
                "DB_USER": "unused",
                "DB_PASSWORD": "",
                "DB_HOST": "localhost",
                "DB_PORT": "5432",
            }.items():
                os.environ.setdefault(key, value)
        from main import app

        return app.openapi()["paths"]
    finally:
        os.chdir(previous_cwd)
        os.environ.clear()
        os.environ.update(previous_env)


def test_route_path_segments_are_kebab_case():
    violating = {}
    for path in _openapi_paths():
        bad = [
            segment
            for segment in path.strip("/").split("/")
            if segment and not segment.startswith("{") and not KEBAB_SEGMENT.fullmatch(segment)
        ]
        if bad:
            violating[path] = bad
    new = {p: bad for p, bad in violating.items() if p not in NON_KEBAB_PATH_BASELINE}
    assert not new, (
        f"Non-kebab-case path segments: {new}. Write static URL segments in "
        "lowercase kebab-case (e.g. /api/v1/cities/{locode}/climate-finance)."
    )
    stale = _stale(NON_KEBAB_PATH_BASELINE, violating)
    assert not stale, (
        f"{stale} no longer violate; remove them from NON_KEBAB_PATH_BASELINE "
        "in tests/agent_conventions.py."
    )


def test_path_and_query_parameter_names_are_snake_case():
    violating = {}
    for path, operations in _openapi_paths().items():
        bad = sorted(
            {
                parameter["name"]
                for operation in operations.values()
                for parameter in operation.get("parameters", [])
                if parameter["in"] in ("path", "query")
                and not SNAKE_NAME.fullmatch(parameter["name"])
            }
        )
        if bad:
            violating[path] = bad
    new = {p: bad for p, bad in violating.items() if p not in NON_SNAKE_PARAM_PATH_BASELINE}
    assert not new, (
        f"Non-snake_case path/query parameter names: {new}. Name parameters in "
        "lowercase snake_case (e.g. country_code, release_id) and do not use Query(alias=...)."
    )
    stale = _stale(NON_SNAKE_PARAM_PATH_BASELINE, violating)
    assert not stale, (
        f"{stale} no longer violate; remove them from NON_SNAKE_PARAM_PATH_BASELINE "
        "in tests/agent_conventions.py."
    )


# --- Alembic migrations ----------------------------------------------------------

# Revisions written before the check; must not grow.
NAIVE_DATETIME_BASELINE = sorted(
    [
        "520c99e561eb_add_crosswalk_tables.py",
        "64eb87bae0a3_add_edgar_tables.py",
        "65608a44ede7_country_code_data_table.py",
        "66e9fef4a07a_add_datasource_and_publisher_tables.py",
        "68a6467bb509_regionwide_emissions.py",
        "88e4463fef06_locode_data_table.py",
        "dc1837707630_ghgrp_table.py",
        "f7b5e625839a_initial_schema.py",
    ]
)

# Modelled tables created before the check without the required columns; must not grow.
MODELLED_TABLE_COLUMNS_BASELINE = sorted(
    [
        "080e981ba25a_add_table_emissions_forecasting.py::ghgi_emission_forecast",
        "1d9bbf3aff0e_create_modelled_schema.py::activity_subcategory",
        "1d9bbf3aff0e_create_modelled_schema.py::emissions",
        "1d9bbf3aff0e_create_modelled_schema.py::emissions_factor",
        "1d9bbf3aff0e_create_modelled_schema.py::global_warming_potential",
        "1d9bbf3aff0e_create_modelled_schema.py::gpc_methodology",
        "3cf90f0fc5a8_create_modelled_climate_action_table.py::cap_climate_action",
        "83dae560c337_formular_values.py::formula_input",
        "83dae560c337_formular_values.py::ghgi_methodology",
        "83dae560c337_formular_values.py::gpc_sector",
        "83dae560c337_formular_values.py::publisher_datasource",
        "92f76aa847c6_create_population_table_globalapi.py::population",
        "a11d9fd3c3eb_add_city_attribute_table.py::city_attribute",
        "b1e6ab175504_ccra_init_schema.py::ccra_impactchain",
        "b1e6ab175504_ccra_init_schema.py::ccra_impactchain_indicator",
        "b1e6ab175504_ccra_init_schema.py::ccra_indicator",
        "b1e6ab175504_ccra_init_schema.py::ccra_riskassessment",
        "d84e47e54741_change_country_region_city_columns_to_.py::city_polygon",
        "f733336b38a6_add_new_table_for_notation_keys.py::ghgi_city_facility_occurance",
    ]
)

# Modelled tables that added a region_name column before the check; must not grow.
REGION_NAME_BASELINE = sorted(
    [
        "5f3e9f2b1c7d_create_modelled_project_catalog_table.py::project_summary",
        "a11d9fd3c3eb_add_city_attribute_table.py::city_attribute",
    ]
)

# Internal reference and provenance tables: timestamps required, release_id not.
RELEASE_ID_EXEMPT_TABLES = {
    "dataset_release",
    "ghgi_methodology",
    "global_warming_potential",
    "gpc_methodology",
    "gpc_sector",
    "publisher_datasource",
}

SQL_CREATE_TABLE = re.compile(
    r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?\"?(\w+)\"?\.\"?(\w+)\"?\s*\((.*?)\)\s*;",
    re.IGNORECASE | re.DOTALL,
)
SQL_ADD_COLUMN = re.compile(
    r"ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?\"?(\w+)\"?\.\"?(\w+)\"?\s+(.*?)(?:;|$)",
    re.IGNORECASE | re.DOTALL,
)
SQL_NAIVE_TIMESTAMP = re.compile(r"\bTIMESTAMP\b(?!\s*(?:\(\s*\d+\s*\)\s*)?WITH\s+TIME\s+ZONE)", re.IGNORECASE)


def _call_name(node):
    return getattr(node.func, "attr", None) or getattr(node.func, "id", None)


def _literal(node):
    return node.value if isinstance(node, ast.Constant) else None


def _upgrade(path):
    """Return the code that runs on upgrade and the SQL strings it can execute.

    That is the module minus downgrade() and the docstring, plus module-level
    string constants it references by name (e.g. op.execute(_UPGRADE_SQL)).
    """
    tree = ast.parse(path.read_text(encoding="utf-8"))
    constants = {}
    scope = []
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name == "downgrade":
            continue
        if isinstance(node, ast.Expr) and isinstance(_literal(node.value), str):
            continue
        if isinstance(node, (ast.Assign, ast.AnnAssign)) and isinstance(_literal(node.value), str):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            for target in targets:
                if isinstance(target, ast.Name):
                    constants[target.id] = node.value.value
            continue
        scope.append(node)
    upgrade = ast.Module(body=scope, type_ignores=[])
    referenced = {
        node.id
        for node in ast.walk(upgrade)
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)
    }
    sql = [
        node.value
        for node in ast.walk(upgrade)
        if isinstance(node, ast.Constant) and isinstance(node.value, str)
    ]
    sql += [value for name, value in constants.items() if name in referenced]
    return upgrade, sql


def _naive_datetimes(path):
    upgrade, sql_strings = _upgrade(path)
    count = 0
    called = set()
    for node in ast.walk(upgrade):
        if isinstance(node, ast.Call) and _call_name(node) in ("DateTime", "TIMESTAMP"):
            called.add(id(node.func))
            timezone = {kw.arg: _literal(kw.value) for kw in node.keywords}.get("timezone")
            if timezone is None and node.args:
                timezone = _literal(node.args[0])
            if timezone is not True:
                count += 1
    # A bare class (sa.Column("x", sa.DateTime)) means timezone=False.
    for node in ast.walk(upgrade):
        if isinstance(node, ast.Attribute):
            name = node.attr
        elif isinstance(node, ast.Name):
            name = node.id
        else:
            continue
        if name in ("DateTime", "TIMESTAMP") and id(node) not in called:
            count += 1
    for sql in sql_strings:
        count += len(SQL_NAIVE_TIMESTAMP.findall(sql))
    return count


def _modelled_tables(path):
    """Yield (operation, table, column names) for each modelled.* table created or altered on upgrade."""
    upgrade, sql_strings = _upgrade(path)
    for node in ast.walk(upgrade):
        if not isinstance(node, ast.Call) or _call_name(node) not in ("create_table", "add_column"):
            continue
        keywords = {kw.arg: kw.value for kw in node.keywords}
        if _literal(keywords.get("schema")) != "modelled" or not node.args:
            continue
        columns = [
            _literal(arg.args[0])
            for arg in node.args[1:]
            if isinstance(arg, ast.Call) and _call_name(arg) == "Column" and arg.args
        ]
        yield _call_name(node), _literal(node.args[0]), set(columns)
    for sql in sql_strings:
        for schema, table, body in SQL_CREATE_TABLE.findall(sql):
            if schema.lower() == "modelled":
                yield "create_table", table, set(re.findall(r"(?:^|,)\s*\"?(\w+)\"?", body))
        for schema, table, body in SQL_ADD_COLUMN.findall(sql):
            if schema.lower() == "modelled":
                yield "add_column", table, set(re.findall(r"ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?\"?(\w+)\"?", body, re.IGNORECASE))


def _revisions():
    return sorted(VERSIONS_DIR.glob("*.py"))


def test_migrations_use_timezone_aware_timestamps():
    violating = {p.name: n for p in _revisions() if (n := _naive_datetimes(p))}
    new = {name: n for name, n in violating.items() if name not in NAIVE_DATETIME_BASELINE}
    assert not new, (
        f"Timestamp columns without a time zone in upgrade(): {new}. Use "
        "sa.DateTime(timezone=True) (TIMESTAMPTZ in raw SQL), never plain TIMESTAMP."
    )
    stale = _stale(NAIVE_DATETIME_BASELINE, violating)
    assert not stale, (
        f"{stale} no longer violate; remove them from NAIVE_DATETIME_BASELINE "
        "in tests/agent_conventions.py."
    )


def test_new_modelled_tables_carry_timestamps_and_release_id():
    violating = {}
    for path in _revisions():
        for operation, table, columns in _modelled_tables(path):
            if operation != "create_table":
                continue
            required = {"created_at", "updated_at"}
            if table not in RELEASE_ID_EXEMPT_TABLES:
                required.add("release_id")
            missing = sorted(required - columns)
            if missing:
                violating[f"{path.name}::{table}"] = missing
    new = {key: m for key, m in violating.items() if key not in MODELLED_TABLE_COLUMNS_BASELINE}
    assert not new, (
        f"modelled.* tables created without required columns: {new}. Give every "
        "modelled table created_at and updated_at (sa.DateTime(timezone=True), "
        "nullable=False, server_default=sa.text('now()')) and a release_id FK to "
        "modelled.dataset_release.release_id, in the same create_table call."
    )
    stale = _stale(MODELLED_TABLE_COLUMNS_BASELINE, violating)
    assert not stale, (
        f"{stale} no longer violate; remove them from MODELLED_TABLE_COLUMNS_BASELINE "
        "in tests/agent_conventions.py."
    )


def test_modelled_tables_have_no_region_name_column():
    violating = sorted(
        {
            f"{path.name}::{table}"
            for path in _revisions()
            for _, table, columns in _modelled_tables(path)
            if "region_name" in columns
        }
    )
    new = sorted(set(violating) - set(REGION_NAME_BASELINE))
    assert not new, (
        f"modelled.* columns named region_name: {new}. Name the column "
        "world_region_name for a world region or admin1_name for a "
        "state/province, so the level is unambiguous."
    )
    stale = _stale(REGION_NAME_BASELINE, violating)
    assert not stale, (
        f"{stale} no longer violate; remove them from REGION_NAME_BASELINE "
        "in tests/agent_conventions.py."
    )
