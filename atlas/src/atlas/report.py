import json
from pathlib import Path

import duckdb

Row = tuple[object, ...]

API_SQL = "SELECT issue, coalesce(method, 'ANY'), path_norm, file, line FROM v_api_drift"
ENV_SQL = "SELECT issue, name, file, line FROM v_env_drift"
TIGHT_SQL = "SELECT tool, category, top_dir, n FROM v_tightening_summary"
CYCLES_SQL = "SELECT cycle, length FROM v_cycles"
METRICS_SQL = (
    "SELECT path, unit, fan_in, fan_out, round(instability, 2), loc,"
    " CASE WHEN god THEN 'god' ELSE '-' END FROM v_module_metrics"
)
ARCH_SQL = (
    "SELECT rule, src || CASE WHEN line > 0 THEN ':' || line ELSE '' END, dst, detail"
    " FROM v_arch_violations"
)
DEAD_SQL = "SELECT lang, kind, name, file, line FROM v_dead_symbols"
ORDER = " ORDER BY 1, 2, 3, 4"
METRICS_ORDER = " ORDER BY fan_in + fan_out DESC, path"


def rows(con: duckdb.DuckDBPyConnection, sql: str, order: str = ORDER) -> list[Row]:
    return con.execute(sql + order).fetchall()


def count_map(con: duckdb.DuckDBPyConnection) -> dict[str, int]:
    result: dict[str, int] = {}
    groups = (
        ("api_drift", "SELECT issue, count(*) FROM v_api_drift GROUP BY issue"),
        ("env_drift", "SELECT issue, count(*) FROM v_env_drift GROUP BY issue"),
        (
            "diagnostics",
            "SELECT tool || '.' || category, count(*) FROM diagnostics GROUP BY ALL",
        ),
        ("arch_violations", "SELECT rule, count(*) FROM v_arch_violations GROUP BY rule"),
        ("dead_symbols", "SELECT lang, count(*) FROM v_dead_symbols GROUP BY lang"),
    )
    for prefix, sql in groups:
        total = 0
        for key, count in sorted(con.execute(sql).fetchall()):
            result[f"{prefix}.{key}"] = count
            total += count
        result[prefix] = total
    result["cycles"] = scalar(con, "SELECT count(*) FROM v_cycles")
    result["god_modules"] = scalar(con, "SELECT count(*) FROM v_module_metrics WHERE god")
    return result


def scalar(con: duckdb.DuckDBPyConnection, sql: str) -> int:
    found = con.execute(sql).fetchone()
    return int(found[0]) if found else 0


def format_row(row: Row, located: bool) -> str:
    if not located:
        return " ".join(str(item) for item in row)
    *head, line = row
    if line == 0:
        return " ".join(str(item) for item in head)
    return " ".join(str(item) for item in head) + f":{line}"


def save(path: Path, counts: dict[str, int]) -> None:
    path.write_text(json.dumps(counts, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def load(path: Path) -> dict[str, int]:
    return json.loads(path.read_text(encoding="utf-8"))
