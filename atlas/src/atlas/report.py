import json
from pathlib import Path

import duckdb

Row = tuple[object, ...]

API_SQL = "SELECT issue, coalesce(method, 'ANY'), path_norm, file, line FROM v_api_drift"
ENV_SQL = "SELECT issue, name, file, line FROM v_env_drift"
TIGHT_SQL = "SELECT tool, category, top_dir, n FROM v_tightening_summary"
ORDER = " ORDER BY 1, 2, 3, 4"


def rows(con: duckdb.DuckDBPyConnection, sql: str) -> list[Row]:
    return con.execute(sql + ORDER).fetchall()


def count_map(con: duckdb.DuckDBPyConnection) -> dict[str, int]:
    result: dict[str, int] = {}
    groups = (
        ("api_drift", "SELECT issue, count(*) FROM v_api_drift GROUP BY issue"),
        ("env_drift", "SELECT issue, count(*) FROM v_env_drift GROUP BY issue"),
        (
            "diagnostics",
            "SELECT tool || '.' || category, count(*) FROM diagnostics GROUP BY ALL",
        ),
    )
    for prefix, sql in groups:
        total = 0
        for key, count in sorted(con.execute(sql).fetchall()):
            result[f"{prefix}.{key}"] = count
            total += count
        result[prefix] = total
    return result


def format_row(row: Row, located: bool) -> str:
    if not located:
        return " ".join(str(item) for item in row)
    *head, line = row
    return " ".join(str(item) for item in head) + f":{line}"


def save(path: Path, counts: dict[str, int]) -> None:
    path.write_text(json.dumps(counts, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def load(path: Path) -> dict[str, int]:
    return json.loads(path.read_text(encoding="utf-8"))
