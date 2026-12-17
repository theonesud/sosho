import json
import os
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import duckdb

from atlas.report import scalar


@dataclass(frozen=True)
class UiExportOptions:
    git: dict[str, object] | None = None
    hotspot_min_score: float = 0.0
    ignore_routes: tuple[str, ...] = ()
    thresholds: dict[str, object] | None = None


def _rows(con: duckdb.DuckDBPyConnection, sql: str, keys: tuple[str, ...]) -> list[dict[str, Any]]:
    return [dict(zip(keys, row, strict=True)) for row in con.execute(sql).fetchall()]


def _units(con: duckdb.DuckDBPyConnection) -> list[dict[str, Any]]:
    base = con.execute(
        """
        SELECT
            m.unit,
            count(*)::INTEGER AS file_count,
            coalesce(sum(m.loc), 0)::INTEGER AS loc,
            count(*) FILTER (WHERE v.god)::INTEGER AS god_count
        FROM modules m
        LEFT JOIN v_module_metrics v ON v.path = m.path
        GROUP BY m.unit
        ORDER BY m.unit
        """
    ).fetchall()
    langs_rows = con.execute(
        "SELECT unit, lang, count(*)::INTEGER FROM modules GROUP BY unit, lang ORDER BY unit, lang"
    ).fetchall()
    langs_by_unit: dict[str, dict[str, int]] = {}
    for unit, lang, count in langs_rows:
        langs_by_unit.setdefault(unit, {})[lang] = count

    diag_rows = con.execute(
        """
        SELECT m.unit, count(*)::INTEGER
        FROM diagnostics d
        JOIN modules m ON m.path = d.file
        GROUP BY m.unit
        """
    ).fetchall()
    diag_by_unit = dict(diag_rows)

    arch_rows = con.execute(
        """
        SELECT m.unit, count(*)::INTEGER
        FROM v_arch_violations a
        JOIN modules m ON m.path = a.src OR m.path = a.dst
        GROUP BY m.unit
        """
    ).fetchall()
    arch_by_unit = dict(arch_rows)

    return [
        {
            "unit": unit,
            "file_count": file_count,
            "loc": loc,
            "lang_counts": langs_by_unit.get(unit, {}),
            "god_count": god_count,
            "diagnostic_count": diag_by_unit.get(unit, 0),
            "arch_violation_count": arch_by_unit.get(unit, 0),
        }
        for unit, file_count, loc, god_count in base
    ]


def _counts(con: duckdb.DuckDBPyConnection, deep: bool) -> dict[str, int]:
    return {
        "modules": scalar(con, "SELECT count(*) FROM modules"),
        "module_edges": scalar(con, "SELECT count(*) FROM module_edges WHERE NOT external"),
        "api_edges": scalar(con, "SELECT count(*) FROM api_edges"),
        "api_contracts": scalar(con, "SELECT count(*) FROM api_contracts"),
        "orphan_endpoints": scalar(
            con, "SELECT count(*) FROM v_api_drift WHERE issue = 'orphan_endpoint'"
        ),
        "broken_calls": scalar(con, "SELECT count(*) FROM v_api_drift WHERE issue = 'broken_call'"),
        "type_drift": scalar(con, "SELECT count(*) FROM v_type_drift"),
        "cycles": scalar(con, "SELECT count(*) FROM v_cycles"),
        "god_modules": scalar(con, "SELECT count(*) FROM v_module_metrics WHERE god"),
        "arch_violations": scalar(con, "SELECT count(*) FROM v_arch_violations"),
        "duplicates": scalar(con, "SELECT count(*) FROM v_duplicates WHERE NOT is_test"),
        "complex_functions": scalar(
            con, "SELECT count(*) FROM v_complexity WHERE issue = 'complex_function'"
        ),
        "large_files": scalar(con, "SELECT count(*) FROM v_complexity WHERE issue = 'large_file'"),
        "dead_symbols": scalar(con, "SELECT count(*) FROM v_dead_symbols") if deep else 0,
        "env_drift": scalar(con, "SELECT count(*) FROM v_env_drift"),
        "untested": scalar(con, "SELECT count(*) FROM v_untested") if deep else 0,
        "test_only": scalar(con, "SELECT count(*) FROM v_test_only") if deep else 0,
        "hidden_coupling": scalar(con, "SELECT count(*) FROM v_hidden_coupling"),
        "doc_drift": scalar(con, "SELECT count(*) FROM v_doc_drift"),
        "config_drift": scalar(con, "SELECT count(*) FROM v_config_drift"),
        "security_issues": scalar(con, "SELECT count(*) FROM v_security_issues"),
        "perf_issues": scalar(con, "SELECT count(*) FROM v_perf_issues"),
        "a11y_issues": scalar(con, "SELECT count(*) FROM v_a11y_issues"),
        "prod_errors": scalar(con, "SELECT count(*) FROM v_prod_errors"),
    }


def _filtered_api_drift(
    con: duckdb.DuckDBPyConnection,
    ignore_routes: tuple[str, ...],
) -> list[dict[str, Any]]:
    rows = _rows(
        con,
        (
            "SELECT issue, method, path_norm, file, line FROM v_api_drift "
            "ORDER BY issue, path_norm, file, line"
        ),
        ("issue", "method", "path_norm", "file", "line"),
    )
    if not ignore_routes:
        return rows
    ignored = set(ignore_routes)
    return [
        row
        for row in rows
        if not (row["issue"] == "orphan_endpoint" and row["path_norm"] in ignored)
    ]


def _filtered_hotspots(
    con: duckdb.DuckDBPyConnection,
    hotspot_min_score: float,
) -> list[dict[str, Any]]:
    rows = _rows(
        con,
        """
        SELECT
            path,
            unit,
            commits,
            fan_in::INTEGER AS fan_in,
            fan_out::INTEGER AS fan_out,
            violations::INTEGER AS violations,
            cov_hits::INTEGER AS cov_hits,
            score
        FROM v_untested_hotspots
        LIMIT 60
        """,
        ("path", "unit", "commits", "fan_in", "fan_out", "violations", "cov_hits", "score"),
    )
    if hotspot_min_score <= 0:
        return rows
    return [row for row in rows if float(row["score"]) >= hotspot_min_score]


def build_ui_snapshot(
    con: duckdb.DuckDBPyConnection,
    deep: bool,
    repo_name: str | None = None,
    options: UiExportOptions | None = None,
) -> dict[str, Any]:
    opts = options or UiExportOptions()
    if deep:
        symbols = _rows(
            con,
            """
            WITH
            in_deg AS (
                SELECT lang, symbol, count(DISTINCT caller)::INTEGER AS fan_in
                FROM symbol_refs
                WHERE role IN ('ref', 'import')
                  AND caller IS NOT NULL
                  AND caller <> symbol
                GROUP BY lang, symbol
            ),
            out_deg AS (
                SELECT lang, caller AS symbol, count(DISTINCT symbol)::INTEGER AS fan_out
                FROM symbol_refs
                WHERE role IN ('ref', 'import')
                  AND caller IS NOT NULL
                  AND caller <> symbol
                GROUP BY lang, caller
            )
            SELECT
                s.symbol,
                s.lang,
                CASE
                    WHEN s.kind IN ('class', 'interface', 'enum', 'type') THEN 'type'
                    WHEN s.kind IN ('function', 'method') THEN 'function'
                    WHEN s.kind = 'property' AND EXISTS (
                        SELECT 1 FROM functions f
                        WHERE f.lang = s.lang AND f.file = s.file AND f.line = s.line
                    ) THEN 'function'
                    ELSE 'variable'
                END AS kind,
                s.name,
                s.file,
                s.line,
                s.end_line,
                coalesce(i.fan_in, 0)::INTEGER AS fan_in,
                coalesce(o.fan_out, 0)::INTEGER AS fan_out,
                (s.kind = 'local_variable') AS is_local
            FROM symbols s
            LEFT JOIN in_deg i ON i.lang = s.lang AND i.symbol = s.symbol
            LEFT JOIN out_deg o ON o.lang = s.lang AND o.symbol = s.symbol
            WHERE s.kind IN (
                'class', 'interface', 'enum', 'type',
                'function', 'method', 'property',
                'variable', 'attribute', 'local_variable'
            )
            ORDER BY s.file, s.line, s.name
            """,
            (
                "symbol",
                "lang",
                "kind",
                "name",
                "file",
                "line",
                "end_line",
                "fan_in",
                "fan_out",
                "is_local",
            ),
        )
        sym_idx = {(s["lang"], s["symbol"]): idx for idx, s in enumerate(symbols)}
        raw_edges = con.execute(
            """
            SELECT
                r.lang,
                src.symbol AS src,
                dst.symbol AS dst,
                r.role,
                min(r.line)::INTEGER AS line,
                count(*)::INTEGER AS count
            FROM symbol_refs r
            JOIN symbols src ON src.lang = r.lang AND src.symbol = r.caller
            JOIN symbols dst ON dst.lang = r.lang AND dst.symbol = r.symbol
            WHERE r.role IN ('ref', 'import')
              AND src.symbol <> dst.symbol
              AND src.kind IN (
                  'class', 'interface', 'enum', 'type',
                  'function', 'method', 'property',
                  'variable', 'attribute'
              )
              AND dst.kind IN (
                  'class', 'interface', 'enum', 'type',
                  'function', 'method', 'property',
                  'variable', 'attribute'
              )
            GROUP BY r.lang, src.symbol, dst.symbol, r.role
            ORDER BY src.symbol, dst.symbol, r.role
            """
        ).fetchall()
        symbol_edges: list[dict[str, Any]] = []
        for lang, src, dst, role, line, count in raw_edges:
            src_i = sym_idx.get((lang, src))
            dst_i = sym_idx.get((lang, dst))
            if src_i is not None and dst_i is not None:
                symbol_edges.append(
                    {
                        "lang": lang,
                        "src": src_i,
                        "dst": dst_i,
                        "role": role,
                        "line": line,
                        "count": count,
                    }
                )
    else:
        symbols = []
        symbol_edges = []

    api_drift = _filtered_api_drift(con, opts.ignore_routes)
    counts = _counts(con, deep)
    counts["orphan_endpoints"] = sum(1 for row in api_drift if row["issue"] == "orphan_endpoint")
    meta: dict[str, Any] = {
        "generated_at": datetime.now(UTC).isoformat(),
        "deep": deep,
        "counts": counts,
    }
    if repo_name:
        meta["repo_name"] = repo_name
    if opts.git is not None:
        meta["git"] = opts.git
    if opts.thresholds:
        meta["thresholds"] = opts.thresholds
    return {
        "meta": meta,
        "units": _units(con),
        "modules": _rows(
            con,
            """
            SELECT
                m.path,
                m.unit,
                m.lang,
                m.loc,
                coalesce(v.fan_in, 0)::INTEGER AS fan_in,
                coalesce(v.fan_out, 0)::INTEGER AS fan_out,
                coalesce(v.instability, 0.0)::DOUBLE AS instability,
                coalesce(v.god, false) AS god
            FROM modules m
            LEFT JOIN v_module_metrics v ON v.path = m.path
            ORDER BY m.path
            """,
            ("path", "unit", "lang", "loc", "fan_in", "fan_out", "instability", "god"),
        ),
        "module_edges": _rows(
            con,
            (
                "SELECT src, dst, lang, line FROM module_edges "
                "WHERE NOT external ORDER BY src, dst, line"
            ),
            ("src", "dst", "lang", "line"),
        ),
        "cycles": _rows(
            con,
            "SELECT cycle, length FROM v_cycles ORDER BY length DESC, cycle",
            ("cycle", "length"),
        ),
        "arch_violations": _rows(
            con,
            "SELECT rule, src, dst, line, detail FROM v_arch_violations ORDER BY rule, src, dst",
            ("rule", "src", "dst", "line", "detail"),
        ),
        "api_edges": _rows(
            con,
            (
                "SELECT side, method, path, path_norm, file, line FROM api_edges "
                "ORDER BY side, path_norm, method, file, line"
            ),
            ("side", "method", "path", "path_norm", "file", "line"),
        ),
        "api_contracts": _rows(
            con,
            """
            SELECT
                method, path_norm, backend_model, frontend_schema,
                b_file, b_line, f_file, f_line, strict
            FROM api_contracts
            ORDER BY path_norm, method, f_file, f_line
            """,
            (
                "method",
                "path_norm",
                "backend_model",
                "frontend_schema",
                "b_file",
                "b_line",
                "f_file",
                "f_line",
                "strict",
            ),
        ),
        "api_drift": api_drift,
        "type_drift": _rows(
            con,
            """
            SELECT issue, method, path_norm, field, detail, b_file, b_line, f_file, f_line
            FROM v_type_drift
            ORDER BY issue, path_norm, field, f_file, f_line
            """,
            (
                "issue",
                "method",
                "path_norm",
                "field",
                "detail",
                "b_file",
                "b_line",
                "f_file",
                "f_line",
            ),
        ),
        "hotspots": _filtered_hotspots(con, opts.hotspot_min_score),
        "complexity": _rows(
            con,
            (
                "SELECT issue, lang, file, line, name, value FROM v_complexity "
                "ORDER BY issue, value DESC, file, line"
            ),
            ("issue", "lang", "file", "line", "name", "value"),
        ),
        "duplicates": _rows(
            con,
            """
            SELECT clone_id, lang, tokens, lines, file_a, start_a, end_a, file_b, start_b, end_b
            FROM v_duplicates
            WHERE NOT is_test
            ORDER BY tokens DESC, file_a, start_a
            """,
            (
                "clone_id",
                "lang",
                "tokens",
                "lines",
                "file_a",
                "start_a",
                "end_a",
                "file_b",
                "start_b",
                "end_b",
            ),
        ),
        "dead_symbols": (
            _rows(
                con,
                (
                    "SELECT lang, kind, name, file, line, symbol FROM v_dead_symbols "
                    "ORDER BY file, line, name"
                ),
                ("lang", "kind", "name", "file", "line", "symbol"),
            )
            if deep
            else []
        ),
        "env_drift": _rows(
            con,
            "SELECT issue, name, file, line FROM v_env_drift ORDER BY issue, file, line, name",
            ("issue", "name", "file", "line"),
        ),
        "untested": (
            _rows(
                con,
                "SELECT lang, kind, name, file, line FROM v_untested ORDER BY file, line, name",
                ("lang", "kind", "name", "file", "line"),
            )
            if deep
            else []
        ),
        "test_only": (
            _rows(
                con,
                "SELECT lang, kind, name, file, line FROM v_test_only ORDER BY file, line, name",
                ("lang", "kind", "name", "file", "line"),
            )
            if deep
            else []
        ),
        "hidden_coupling": _rows(
            con,
            (
                "SELECT file_a, file_b, shared_commits, coupling_score "
                "FROM v_hidden_coupling ORDER BY coupling_score DESC, file_a, file_b"
            ),
            ("file_a", "file_b", "shared_commits", "coupling_score"),
        ),
        "symbols": symbols,
        "symbol_edges": symbol_edges,
        "config_drift": _rows(
            con,
            (
                "SELECT source, line, kind, target FROM v_config_drift "
                "ORDER BY source, line, kind, target"
            ),
            ("source", "line", "kind", "target"),
        ),
        "doc_drift": _rows(
            con,
            "SELECT doc, line, kind, target FROM v_doc_drift ORDER BY doc, line, kind, target",
            ("doc", "line", "kind", "target"),
        ),
        "security_issues": _rows(
            con,
            (
                "SELECT rule, severity, file, line, detail FROM v_security_issues "
                "ORDER BY file, line, rule"
            ),
            ("rule", "severity", "file", "line", "detail"),
        ),
        "perf_issues": _rows(
            con,
            (
                "SELECT rule, severity, file, line, detail FROM v_perf_issues "
                "ORDER BY file, line, rule"
            ),
            ("rule", "severity", "file", "line", "detail"),
        ),
        "a11y_issues": _rows(
            con,
            (
                "SELECT rule, severity, file, line, detail FROM v_a11y_issues "
                "ORDER BY file, line, rule"
            ),
            ("rule", "severity", "file", "line", "detail"),
        ),
        "prod_errors": _rows(
            con,
            (
                "SELECT source, file, line, count, message, last_seen FROM v_prod_errors "
                "ORDER BY count DESC, file, line"
            ),
            ("source", "file", "line", "count", "message", "last_seen"),
        ),
    }


def export_ui_snapshot(
    con: duckdb.DuckDBPyConnection,
    data: Path,
    deep: bool,
    repo_name: str | None = None,
    options: UiExportOptions | None = None,
) -> Path:
    data.mkdir(parents=True, exist_ok=True)
    target = data / "ui.json"
    temp = data / "ui.json.tmp"
    payload = build_ui_snapshot(con, deep, repo_name=repo_name, options=options)
    with temp.open("w", encoding="utf-8") as handle:
        json.dump(payload, handle, separators=(",", ":"))
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temp, target)
    return target
