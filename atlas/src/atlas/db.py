from importlib import resources
from pathlib import Path

import duckdb

TABLES = (
    "api_edges",
    "env_vars",
    "infra_wiring",
    "diagnostics",
    "modules",
    "module_edges",
    "symbols",
    "symbol_refs",
    "symbol_exclusions",
    "duplicates",
    "functions",
    "limits",
    "doc_refs",
    "config_refs",
    "api_schemas",
    "api_contracts",
    "test_coverage",
    "git_cochange",
    "file_churn",
    "intent_notes",
    "security_issues",
    "perf_issues",
    "a11y_issues",
    "prod_errors",
)
VIEWS = (
    "v_env_drift",
    "v_api_drift",
    "v_tightening_summary",
    "v_cycles",
    "v_module_metrics",
    "v_arch_violations",
    "v_dead_symbols",
    "v_duplicates",
    "v_complexity",
    "v_untested",
    "v_test_only",
    "v_doc_drift",
    "v_config_drift",
    "v_type_drift",
    "v_symbol_diff",
    "v_hidden_coupling",
    "v_untested_hotspots",
    "v_stale_intent",
    "v_security_issues",
    "v_perf_issues",
    "v_a11y_issues",
    "v_prod_errors",
)
SCHEMAS = (
    "schema.sql",
    "schema_v2.sql",
    "schema_v3.sql",
    "schema_v4.sql",
    "schema_v5.sql",
    "schema_v6.sql",
    "schema_v7.sql",
    "schema_v8.sql",
)


def connect(path: Path) -> duckdb.DuckDBPyConnection:
    path.parent.mkdir(parents=True, exist_ok=True)
    return duckdb.connect(str(path))


def reset(con: duckdb.DuckDBPyConnection) -> None:
    for view in VIEWS:
        con.execute(f"DROP VIEW IF EXISTS {view}")
    for table in TABLES:
        con.execute(f"DROP TABLE IF EXISTS {table}")
    for name in SCHEMAS:
        con.execute(resources.files("atlas").joinpath(name).read_text(encoding="utf-8"))


def snapshot_symbols(con: duckdb.DuckDBPyConnection) -> int:
    con.execute("DELETE FROM symbols_prev")
    con.execute("INSERT INTO symbols_prev SELECT * FROM symbols")
    found = con.execute("SELECT count(*) FROM symbols_prev").fetchone()
    return int(found[0]) if found else 0
