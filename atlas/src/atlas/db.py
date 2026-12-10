from importlib import resources
from pathlib import Path

import duckdb

TABLES = ("api_edges", "env_vars", "infra_wiring", "diagnostics")
VIEWS = ("v_env_drift", "v_api_drift", "v_tightening_summary")


def connect(path: Path) -> duckdb.DuckDBPyConnection:
    path.parent.mkdir(parents=True, exist_ok=True)
    return duckdb.connect(str(path))


def reset(con: duckdb.DuckDBPyConnection) -> None:
    for view in VIEWS:
        con.execute(f"DROP VIEW IF EXISTS {view}")
    for table in TABLES:
        con.execute(f"DROP TABLE IF EXISTS {table}")
    con.execute(resources.files("atlas").joinpath("schema.sql").read_text(encoding="utf-8"))
