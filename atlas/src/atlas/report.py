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
DUP_SQL = (
    "SELECT tokens, lines, file_a || ':' || start_a, file_b || ':' || start_b"
    " FROM v_duplicates WHERE NOT is_test"
)
DUP_ORDER = " ORDER BY tokens DESC, file_a, start_a"
COMPLEXITY_SQL = "SELECT issue, name, file || ':' || line, value FROM v_complexity"
COMPLEXITY_ORDER = " ORDER BY issue, value DESC, file, line"
TEST_ONLY_SQL = "SELECT lang, kind, name, file || ':' || line FROM v_test_only"
DOC_SQL = "SELECT kind, target, doc, line FROM v_doc_drift"
TYPE_SQL = (
    "SELECT issue, method || ' ' || path_norm, detail, b_file || ':' || b_line,"
    " f_file || ':' || f_line FROM v_type_drift"
)
CONFIG_SQL = "SELECT kind, target, source, line FROM v_config_drift"
STALE_INTENT_SQL = "SELECT id, target, source_ref FROM v_stale_intent"
DEEP_PREFIXES = ("dead_symbols", "untested.", "test_only", "doc_drift.symbol")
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
        ("doc_drift", "SELECT kind, count(*) FROM v_doc_drift GROUP BY kind"),
        ("config_drift", "SELECT kind, count(*) FROM v_config_drift GROUP BY kind"),
        ("type_drift", "SELECT issue, count(*) FROM v_type_drift GROUP BY issue"),
    )
    deep = scalar(con, "SELECT count(*) FROM symbols") > 0
    if deep:
        groups += (("dead_symbols", "SELECT lang, count(*) FROM v_dead_symbols GROUP BY lang"),)
    for prefix, sql in groups:
        total = 0
        for key, count in sorted(con.execute(sql).fetchall()):
            result[f"{prefix}.{key}"] = count
            total += count
        result[prefix] = total
    result["duplicates"] = scalar(con, "SELECT count(*) FROM v_duplicates WHERE NOT is_test")
    for prefix, sql in (
        ("complexity", "SELECT issue, count(*) FROM v_complexity GROUP BY issue"),
        *(("untested", "SELECT lang, count(*) FROM v_untested GROUP BY lang"),) * deep,
    ):
        for key, count in sorted(con.execute(sql).fetchall()):
            result[f"{prefix}.{key}"] = count
    if deep:
        result["test_only"] = scalar(con, "SELECT count(*) FROM v_test_only")
    result["cycles"] = scalar(con, "SELECT count(*) FROM v_cycles")
    result["god_modules"] = scalar(con, "SELECT count(*) FROM v_module_metrics WHERE god")
    result["security_issues"] = scalar(con, "SELECT count(*) FROM v_security_issues")
    result["perf_issues"] = scalar(con, "SELECT count(*) FROM v_perf_issues")
    result["a11y_issues"] = scalar(con, "SELECT count(*) FROM v_a11y_issues")
    result["prod_errors"] = scalar(con, "SELECT count(*) FROM v_prod_errors")
    if scalar(con, "SELECT count(*) FROM intent_notes") > 0:
        result["stale_intent"] = scalar(con, "SELECT count(*) FROM v_stale_intent")
    return result


def is_deep_key(key: str) -> bool:
    return key.startswith(DEEP_PREFIXES)


def families(counts: dict[str, int]) -> dict[str, int]:
    summed: dict[str, int] = {}
    for key, value in counts.items():
        family, dot, _ = key.partition(".")
        if dot:
            summed[family] = summed.get(family, 0) + value
    for key, value in counts.items():
        if "." not in key and key not in summed:
            summed[key] = value
    return summed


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
