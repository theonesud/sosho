from pathlib import Path
from typing import NamedTuple

import duckdb

from atlas import intelligence
from atlas.config import Config
from atlas.ingest.files import copy_rows

DEEP_HINT = "no symbol data, run atlas sync --deep"
SCOPE_MACRO = (
    "CREATE TEMP MACRO in_scope(p, s) AS list_bool_or("
    "list_transform(s, lambda x: x = '' OR p = x OR starts_with(p, x || '/')))"
)
CODE_MACRO = (
    "CREATE TEMP MACRO is_code(k) AS "
    "list_contains(['function', 'method', 'class', 'variable', 'interface', 'type', 'enum',"
    " 'property'], k)"
)
TEST_MACRO = "CREATE TEMP MACRO is_test(u) AS regexp_matches(u, '(:tests|/tests)$')"
ENTRY_FILE = "/main.tsx"


class GraphError(Exception):
    pass


class Sym(NamedTuple):
    lang: str
    symbol: str
    kind: str
    name: str
    file: str
    line: int

    def label(self) -> str:
        return f"{self.name} {self.kind} {self.file}:{self.line}"


def open_db(path: Path) -> duckdb.DuckDBPyConnection:
    if not path.is_file():
        raise GraphError("no database found, run atlas sync --deep")
    con = duckdb.connect(str(path), read_only=True)
    found = con.execute("SELECT count(*) FROM symbols").fetchone()
    if not found or not found[0]:
        con.close()
        raise GraphError(DEEP_HINT)
    for macro in (SCOPE_MACRO, CODE_MACRO, TEST_MACRO):
        con.execute(macro)
    return con


def norm_scope(sub: str | None) -> str:
    return (sub or "").strip().strip("/")


def clip(title: str, lines: list[str], limit: int) -> list[str]:
    out = [f"== {title} =="]
    out.extend(lines[:limit])
    if len(lines) > limit:
        out.append(f"... {len(lines) - limit} more")
    return out


def units_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    rows = con.execute(
        "SELECT unit, sum(fan_in + fan_out) AS deg, count(*), sum(loc), avg(instability)"
        " FROM v_module_metrics WHERE in_scope(path, ?::VARCHAR[]) AND NOT is_test(unit)"
        " GROUP BY unit ORDER BY deg DESC, unit",
        [scope],
    ).fetchall()
    lines = [
        f"{unit} edges={deg} modules={n} loc={loc} inst={'-' if inst is None else f'{inst:.2f}'}"
        for unit, deg, n, loc, inst in rows
    ]
    return clip("Units by fan_in+fan_out (tests excluded)", lines, limit)


def god_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    rows = con.execute(
        "SELECT path, fan_in, fan_out, loc FROM v_module_metrics"
        " WHERE god AND in_scope(path, ?::VARCHAR[]) ORDER BY fan_in + fan_out DESC, path",
        [scope],
    ).fetchall()
    lines = [f"{path} in={i} out={o} loc={loc}" for path, i, o, loc in rows]
    return clip("God modules", lines, limit)


def under(path: str, scope: list[str]) -> bool:
    return any(s in ("", path) or path.startswith(f"{s}/") for s in scope)


def cycles_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    rows = con.execute("SELECT cycle, length FROM v_cycles ORDER BY length, cycle").fetchall()
    keep = [c for c, _ in rows if any(under(p, scope) for p in str(c).split(" -> "))]
    return clip(f"Cycles ({len(keep)})", keep, limit)


def arch_rows(
    con: duckdb.DuckDBPyConnection, scope: list[str]
) -> list[tuple[str, str, int, str, str]]:
    rows = con.execute(
        "SELECT rule, src, line, dst, detail FROM v_arch_violations ORDER BY rule, src, dst"
    ).fetchall()
    seen: set[str] = set()
    keep: list[tuple[str, str, int, str, str]] = []
    for rule, src, line, dst, detail in rows:
        if not (under(str(src), scope) or under(str(dst), scope)):
            continue
        if rule == "unit_cycle":
            if detail in seen:
                continue
            seen.add(str(detail))
        keep.append((str(rule), str(src), int(line), str(dst), str(detail)))
    return keep


def arch_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    keep = [
        f"{rule} {src}{f':{line}' if line else ''} {dst} {detail}"
        for rule, src, line, dst, detail in arch_rows(con, scope)
    ]
    return clip(f"Arch violations ({len(keep)})", keep, limit)


def routes_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    rows = con.execute(
        "SELECT method, path, file, line FROM api_edges"
        " WHERE side = 'backend' AND in_scope(file, ?::VARCHAR[]) ORDER BY path, method",
        [scope],
    ).fetchall()
    lines = [f"{m} {path} {file}:{line}" for m, path, file, line in rows]
    return clip(f"Backend routes ({len(lines)})", lines, limit)


def entries_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    rows = con.execute(
        "SELECT path, loc FROM modules m WHERE lang = 'ts' AND in_scope(path, ?::VARCHAR[])"
        " AND NOT is_test(unit) AND NOT ends_with(path, '.d.ts')"
        " AND (ends_with(path, ?) OR NOT EXISTS (SELECT 1 FROM module_edges e"
        " WHERE e.dst = m.path AND NOT e.external))"
        " ORDER BY NOT ends_with(path, ?), path",
        [scope, ENTRY_FILE, ENTRY_FILE],
    ).fetchall()
    lines = [f"{path} loc={loc}" for path, loc in rows]
    return clip(f"Frontend entry points ({len(lines)}, no internal importer)", lines, limit)


def dead_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    rows = con.execute(
        "SELECT m.unit, count(*) FROM v_dead_symbols d JOIN modules m ON m.path = d.file"
        " WHERE in_scope(d.file, ?::VARCHAR[]) GROUP BY m.unit ORDER BY 2 DESC, 1",
        [scope],
    ).fetchall()
    total = sum(int(n) for _, n in rows)
    return clip(f"Dead symbols ({total})", [f"{unit} {n}" for unit, n in rows], limit)


def duplicates_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    rows = con.execute(
        "SELECT tokens, file_a, start_a, file_b, start_b FROM v_duplicates WHERE NOT is_test"
        " AND (in_scope(file_a, ?::VARCHAR[]) OR in_scope(file_b, ?::VARCHAR[]))"
        " ORDER BY tokens DESC, file_a, start_a",
        [scope, scope],
    ).fetchall()
    lines = [f"{t} tokens {a}:{sa} {b}:{sb}" for t, a, sa, b, sb in rows]
    return clip(f"Duplicates ({len(lines)})", lines, limit)


def complexity_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    rows = con.execute(
        "SELECT c.issue, c.name, c.file, c.line, c.value FROM v_complexity c"
        " JOIN limits l ON l.issue = c.issue WHERE in_scope(c.file, ?::VARCHAR[])"
        " ORDER BY c.value::DOUBLE / l.value DESC, c.file, c.line",
        [scope],
    ).fetchall()
    lines = [f"{issue} {name} {file}:{line} {value}" for issue, name, file, line, value in rows]
    return clip(f"Complexity hotspots ({len(lines)})", lines, limit)


def untested_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    rows = con.execute(
        "SELECT m.unit, count(*) FROM v_untested u JOIN modules m ON m.path = u.file"
        " WHERE in_scope(u.file, ?::VARCHAR[]) GROUP BY m.unit ORDER BY 2 DESC, 1",
        [scope],
    ).fetchall()
    total = sum(int(n) for _, n in rows)
    return clip(f"Untested symbols ({total})", [f"{unit} {n}" for unit, n in rows], limit)


def doc_drift_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    rows = con.execute(
        "SELECT kind, target, doc, line FROM v_doc_drift WHERE in_scope(doc, ?::VARCHAR[])"
        " ORDER BY 1, 2, 3, 4",
        [scope],
    ).fetchall()
    lines = [f"{kind} {target} {doc}:{line}" for kind, target, doc, line in rows]
    return clip(f"Docs drift ({len(lines)})", lines, limit)


def config_drift_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    rows = con.execute(
        "SELECT kind, target, source, line FROM v_config_drift"
        " WHERE in_scope(source, ?::VARCHAR[]) ORDER BY 1, 2, 3, 4",
        [scope],
    ).fetchall()
    lines = [f"{kind} {target} {source}:{line}" for kind, target, source, line in rows]
    return clip(f"Config drift ({len(lines)})", lines, limit)


def type_drift_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    rows = con.execute(
        "SELECT issue, method, path_norm, detail, b_file, b_line, f_file, f_line FROM v_type_drift"
        " WHERE in_scope(b_file, ?::VARCHAR[]) OR in_scope(f_file, ?::VARCHAR[])"
        " ORDER BY 1, 2, 3, 4",
        [scope, scope],
    ).fetchall()
    lines = [f"{i} {m} {p} {d} {bf}:{bl} {ff}:{fl}" for i, m, p, d, bf, bl, ff, fl in rows]
    return clip(f"Type drift ({len(lines)})", lines, limit)


def map_lines(con: duckdb.DuckDBPyConnection, subdir: str | None, limit: int) -> list[str]:
    scope = [norm_scope(subdir)]
    out: list[str] = []
    for build in (
        units_section,
        god_section,
        cycles_section,
        arch_section,
        routes_section,
        entries_section,
        dead_section,
        duplicates_section,
        complexity_section,
        untested_section,
        doc_drift_section,
        config_drift_section,
        type_drift_section,
    ):
        out.extend(build(con, scope, limit))
    return out


def sym_rows(con: duckdb.DuckDBPyConnection, file: str | None, name: str | None) -> list[Sym]:
    rows = con.execute(
        "SELECT lang, symbol, kind, name, file, line FROM symbols WHERE is_code(kind)"
        " AND (?::VARCHAR IS NULL OR file = ?) AND (?::VARCHAR IS NULL OR name = ?)"
        " ORDER BY file, line",
        [file, file, name, name],
    ).fetchall()
    return [Sym(*row) for row in rows]


def ambiguous(target: str, found: list[Sym]) -> GraphError:
    shown = [f"  {sym.label()}" for sym in found[:10]]
    more = [f"  ... {len(found) - 10} more"] if len(found) > 10 else []
    head = f"{target} is ambiguous, {len(found)} matches. Use path:Name."
    return GraphError("\n".join([head, *shown, *more]))


def resolve_target(
    con: duckdb.DuckDBPyConnection, target: str
) -> tuple[list[Sym], list[str], str | None]:
    is_file = con.execute(
        "SELECT (SELECT count(*) FROM modules WHERE path = ?)"
        " + (SELECT count(*) FROM symbols WHERE file = ?)",
        [target, target],
    ).fetchone()
    if is_file and is_file[0]:
        found = sym_rows(con, target, None)
        rows = con.execute(
            "SELECT DISTINCT src FROM module_edges WHERE dst = ? AND NOT external ORDER BY src",
            [target],
        ).fetchall()
        return found, [str(r[0]) for r in rows], target
    if ":" in target:
        file, name = target.rsplit(":", 1)
        found = sym_rows(con, file, name)
    else:
        found = sym_rows(con, None, target)
    if not found:
        raise GraphError(f"{target} matches no file or symbol")
    if len(found) > 1:
        raise ambiguous(target, found)
    return found, [], None


class Handler(NamedTuple):
    method: str
    path: str
    path_norm: str
    file: str
    line: int


def handlers_of(con: duckdb.DuckDBPyConnection, symbols: list[str]) -> dict[str, list[Handler]]:
    rows = con.execute(
        "SELECT s.symbol, a.method, a.path, a.path_norm, a.file, a.line FROM api_edges a"
        " JOIN symbols s ON s.lang = 'py' AND s.file = a.file AND s.kind = 'function'"
        " AND s.line = (SELECT min(t.line) FROM symbols t WHERE t.lang = 'py'"
        " AND t.file = a.file AND t.kind = 'function' AND t.line > a.line)"
        " WHERE a.side = 'backend' AND list_contains(?::VARCHAR[], s.symbol)",
        [symbols],
    ).fetchall()
    found: dict[str, list[Handler]] = {}
    for symbol, *rest in rows:
        found.setdefault(str(symbol), []).append(Handler(*rest))
    return found


def callers_of(
    con: duckdb.DuckDBPyConnection, starts: list[tuple[str, str, int]], depth: int
) -> dict[str, list[str]]:
    con.execute("CREATE OR REPLACE TEMP TABLE blast_start(lang TEXT, symbol TEXT, depth INTEGER)")
    copy_rows(con, "blast_start", starts)
    rows = con.execute(
        "WITH RECURSIVE code AS (SELECT symbol FROM symbols WHERE is_code(kind)),"
        " up(lang, callee, caller, depth) AS ("
        " SELECT r.lang, r.symbol, r.caller, s.depth + 1 FROM blast_start s"
        " JOIN symbol_refs r ON r.lang = s.lang AND r.symbol = s.symbol"
        " JOIN code c ON c.symbol = r.caller"
        " WHERE r.role = 'ref' AND r.caller <> r.symbol AND s.depth < $d"
        " UNION"
        " SELECT r.lang, r.symbol, r.caller, up.depth + 1 FROM up"
        " JOIN symbol_refs r ON r.lang = up.lang AND r.symbol = up.caller"
        " JOIN code c ON c.symbol = r.caller"
        " WHERE r.role = 'ref' AND r.caller <> r.symbol AND up.depth < $d)"
        " SELECT DISTINCT callee, caller FROM up ORDER BY 1, 2",
        {"d": depth},
    ).fetchall()
    found: dict[str, list[str]] = {}
    for callee, caller in rows:
        found.setdefault(str(callee), []).append(str(caller))
    return found


def info_of(con: duckdb.DuckDBPyConnection, symbols: list[str]) -> dict[str, Sym]:
    rows = con.execute(
        "SELECT lang, symbol, kind, name, file, line FROM symbols"
        " WHERE list_contains(?::VARCHAR[], symbol)",
        [symbols],
    ).fetchall()
    return {str(r[1]): Sym(*r) for r in rows}


def dfs(
    starts: list[tuple[str, int]], edges: dict[str, list[str]], limit: int
) -> list[tuple[int, int, str]]:
    seen: set[str] = set()
    out: list[tuple[int, int, str]] = []

    def visit(symbol: str, depth: int, indent: int) -> None:
        if symbol in seen:
            return
        seen.add(symbol)
        out.append((indent, depth, symbol))
        if depth < limit:
            for caller in edges.get(symbol, []):
                visit(caller, depth + 1, indent + 1)

    for symbol, depth in starts:
        visit(symbol, depth, 0)
    return out


def site_symbol(con: duckdb.DuckDBPyConnection, file: str, line: int) -> str | None:
    found = con.execute(
        "SELECT symbol FROM symbols WHERE lang = 'ts' AND file = ?"
        " AND is_code(kind) AND line <= ? AND end_line >= ?"
        " ORDER BY end_line - line, line DESC LIMIT 1",
        [file, line, line],
    ).fetchone()
    return str(found[0]) if found else None


def frontend_calls(
    con: duckdb.DuckDBPyConnection, handler: Handler
) -> list[tuple[str, str, int, str | None]]:
    rows = con.execute(
        "SELECT method, file, line FROM api_edges WHERE side = 'frontend' AND path_norm = ?"
        " AND (method IS NULL OR method = ?) ORDER BY file, line",
        [handler.path_norm, handler.method],
    ).fetchall()
    return [(str(m or "ANY"), str(f), int(n), site_symbol(con, str(f), int(n))) for m, f, n in rows]


def tree_lines(
    nodes: list[tuple[int, int, str]],
    info: dict[str, Sym],
    marks: dict[str, str],
    importers: list[str],
) -> list[str]:
    lines = [
        f"{'  ' * indent}d{depth} {info[s].label()}{marks.get(s, '')}"
        for indent, depth, s in nodes
        if s in info
    ]
    lines.extend(f"  d1 {path} (module importer)" for path in importers)
    return lines


def top_level(con: duckdb.DuckDBPyConnection, symbols: list[str]) -> list[str]:
    rows = con.execute(
        "SELECT s FROM unnest(?::VARCHAR[]) AS t(s) WHERE NOT EXISTS (SELECT 1 FROM symbol_refs r"
        " WHERE r.symbol = t.s AND r.role = 'ref' AND r.caller IS NOT NULL AND r.caller <> t.s)",
        [symbols],
    ).fetchall()
    return [str(r[0]) for r in rows]


def contract_lines(
    con: duckdb.DuckDBPyConnection, starts: list[Sym], file: str | None
) -> list[str]:
    names = [s.name for s in starts if s.lang == "py" and s.kind == "class"]
    files = [file] if file else sorted({s.file for s in starts if s.lang == "py"})
    rows = con.execute(
        "SELECT DISTINCT c.method, c.path_norm, c.backend_model, c.frontend_schema,"
        " c.f_file, c.f_line FROM api_contracts c WHERE replace(c.backend_model, '[]', '') IN"
        " (SELECT model FROM api_schemas WHERE side = 'backend'"
        " AND list_contains(?::VARCHAR[], file)"
        " AND (? OR list_contains(?::VARCHAR[], model))) ORDER BY 1, 2, 3, 4",
        [files, file is not None, names],
    ).fetchall()
    return [f"{m} {p} {b} -> {s} {ff}:{fl}" for m, p, b, s, ff, fl in rows]


def blast_lines(con: duckdb.DuckDBPyConnection, target: str, depth: int, limit: int) -> list[str]:
    starts, importers, file = resolve_target(con, target)
    py = [(s.symbol, 0) for s in starts if s.lang == "py"]
    ts = [(s.symbol, 0) for s in starts if s.lang == "ts"]
    py_edges = callers_of(con, [("py", s, d) for s, d in py], depth) if py else {}
    py_nodes = dfs(py, py_edges, depth)
    reached = [s for _, _, s in py_nodes]
    handlers = handlers_of(con, reached)
    depths = {s: d for _, d, s in py_nodes}
    marks: dict[str, str] = {}
    http: list[tuple[str, str | None]] = []
    jumps: list[tuple[str, int]] = []
    for symbol, found in handlers.items():
        for h in found:
            marks[symbol] = f" [route {h.method} {h.path}]"
            http.append((f"{h.method} {h.path_norm} {h.file}:{h.line}", ""))
            for method, ffile, fline, site in frontend_calls(con, h):
                http.append((f"  <- {method} call {ffile}:{fline}", site))
                if site is not None:
                    jumps.append((site, depths[symbol] + 1))
    ts_starts = ts + jumps
    ts_edges = callers_of(con, [("ts", s, d) for s, d in ts_starts], depth) if ts_starts else {}
    ts_nodes = dfs(ts_starts, ts_edges, depth)
    ts_syms = [s for _, _, s in ts_nodes]
    info = info_of(con, reached + ts_syms)
    top = top_level(con, ts_syms) if ts_syms else []
    py_imp = [p for p in importers if p.endswith(".py")]
    ts_imp = [p for p in importers if not p.endswith(".py")]
    out = [f"blast {target} depth={depth} start={len(starts)} symbols"]
    if file:
        out[0] += f", {len(importers)} importer modules"
    out += clip("Backend (by depth)", tree_lines(py_nodes, info, marks, py_imp), limit)
    named = [
        text
        if sym == ""
        else f"{text} in {info[sym].name if sym in info else 'no enclosing symbol'}"
        for text, sym in http
    ]
    out += clip("HTTP routes", named, limit)
    contracts = contract_lines(con, starts, file)
    if contracts:
        out += clip("Type contracts fed", contracts, limit)
    out += clip("Frontend (by depth)", tree_lines(ts_nodes, info, {}, ts_imp), limit)
    tops = [f"{info[s].label()}" for s in top if s in info and info[s].kind != "module"]
    out += clip("Top-level frontend symbols", tops, limit)
    out.extend(intelligence.context_footer(con, sorted({s.file for s in starts})))
    out.append(
        f"summary: backend={len(py_nodes)} routes={len(handlers)} "
        f"frontend={len(ts_nodes)} top_level={len(tops)}"
    )
    return out


Domains = dict[str, dict[str, tuple[int, int]]]


def find_domains(con: duckdb.DuckDBPyConnection, config: Config) -> Domains:
    roots = [pattern.removesuffix("/*") for pattern in config.domain_roots]
    found: Domains = {}
    for path, loc in con.execute("SELECT path, loc FROM modules").fetchall():
        for root in roots:
            rest = str(path).removeprefix(f"{root}/")
            if rest == path or "/" not in rest:
                continue
            files, lines = found.setdefault(rest.split("/")[0], {}).get(root, (0, 0))
            found[rest.split("/")[0]][root] = (files + 1, lines + int(loc))
    return {name: spread for name, spread in found.items() if len(spread) >= 2}


def count_pairs(label: str, pairs: list[tuple[str, int]]) -> str:
    total = sum(n for _, n in pairs)
    detail = ", ".join(f"{key} {n}" for key, n in pairs)
    return f"{label}: {total}" + (f" ({detail})" if detail else "")


def grouped(con: duckdb.DuckDBPyConnection, sql: str, scope: list[str]) -> list[tuple[str, int]]:
    return [(str(k), int(n)) for k, n in con.execute(sql, [scope]).fetchall()]


def env_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    rows = con.execute(
        "SELECT name, min(file || ':' || line), count(*) FROM env_vars"
        " WHERE role LIKE 'read\\_%' ESCAPE '\\' AND in_scope(file, ?::VARCHAR[])"
        " GROUP BY name ORDER BY name",
        [scope],
    ).fetchall()
    lines = [f"{name} {where}" + (f" +{n - 1}" if n > 1 else "") for name, where, n in rows]
    return clip(f"Env vars read ({len(lines)})", lines, limit)


def boundary_section(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int) -> list[str]:
    sql = (
        "WITH e AS (SELECT DISTINCT src, dst FROM module_edges WHERE NOT external)"
        " SELECT s.unit, d.unit, count(*) FROM e JOIN modules s ON s.path = e.src"
        " JOIN modules d ON d.path = e.dst WHERE in_scope(e.src, ?::VARCHAR[]) = {out}"
        " AND in_scope(e.dst, ?::VARCHAR[]) = {inn} AND NOT is_test(s.unit)"
        " AND NOT is_test(d.unit) GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2"
    )
    out: list[str] = []
    for title, flags in (("Edges out", ("true", "false")), ("Edges in", ("false", "true"))):
        rows = con.execute(sql.format(out=flags[0], inn=flags[1]), [scope, scope]).fetchall()
        out += clip(title, [f"{a} -> {b} {n}" for a, b, n in rows], limit)
    return out


def health_lines(con: duckdb.DuckDBPyConnection, scope: list[str]) -> list[str]:
    api = grouped(
        con,
        "SELECT issue, count(*) FROM v_api_drift WHERE in_scope(file, ?::VARCHAR[])"
        " GROUP BY issue ORDER BY issue",
        scope,
    )
    env = grouped(
        con,
        "SELECT issue, count(*) FROM v_env_drift WHERE in_scope(file, ?::VARCHAR[])"
        " GROUP BY issue ORDER BY issue",
        scope,
    )
    diag = grouped(
        con,
        "SELECT tool || '.' || category, count(*) FROM diagnostics"
        " WHERE in_scope(file, ?::VARCHAR[]) GROUP BY ALL ORDER BY 1",
        scope,
    )
    dead = grouped(
        con,
        "SELECT lang, count(*) FROM v_dead_symbols WHERE in_scope(file, ?::VARCHAR[])"
        " GROUP BY lang ORDER BY lang",
        scope,
    )
    dups = con.execute(
        "SELECT count(*) FROM v_duplicates WHERE NOT is_test"
        " AND (in_scope(file_a, ?::VARCHAR[]) OR in_scope(file_b, ?::VARCHAR[]))",
        [scope, scope],
    ).fetchone()
    cx = grouped(
        con,
        "SELECT issue, count(*) FROM v_complexity WHERE in_scope(file, ?::VARCHAR[])"
        " GROUP BY issue ORDER BY issue",
        scope,
    )
    untested = grouped(
        con,
        "SELECT lang, count(*) FROM v_untested WHERE in_scope(file, ?::VARCHAR[])"
        " GROUP BY lang ORDER BY lang",
        scope,
    )
    test_only = grouped(
        con,
        "SELECT lang, count(*) FROM v_test_only WHERE in_scope(file, ?::VARCHAR[])"
        " GROUP BY lang ORDER BY lang",
        scope,
    )
    doc_drift = grouped(
        con,
        "SELECT kind, count(*) FROM v_doc_drift WHERE in_scope(doc, ?::VARCHAR[])"
        " GROUP BY kind ORDER BY kind",
        scope,
    )
    config_drift = grouped(
        con,
        "SELECT kind, count(*) FROM v_config_drift WHERE in_scope(source, ?::VARCHAR[])"
        " GROUP BY kind ORDER BY kind",
        scope,
    )
    type_drift = [
        (str(k), int(n))
        for k, n in con.execute(
            "SELECT issue, count(*) FROM v_type_drift WHERE in_scope(b_file, ?::VARCHAR[])"
            " OR in_scope(f_file, ?::VARCHAR[]) GROUP BY issue ORDER BY issue",
            [scope, scope],
        ).fetchall()
    ]
    cycles = [c for c, _ in con.execute("SELECT cycle, 0 FROM v_cycles").fetchall()]
    mine = [c for c in cycles if any(under(p, scope) for p in str(c).split(" -> "))]
    arch: dict[str, int] = {}
    for rule, *_ in arch_rows(con, scope):
        arch[rule] = arch.get(rule, 0) + 1
    return [
        "== Health ==",
        count_pairs("api_drift", api),
        count_pairs("env_drift", env),
        f"cycles: {len(mine)}",
        count_pairs("arch_violations", sorted(arch.items())),
        count_pairs("dead_symbols", dead),
        f"duplicates: {dups[0] if dups else 0}",
        count_pairs("complexity", cx),
        count_pairs("untested", untested),
        count_pairs("test_only", test_only),
        count_pairs("doc_drift", doc_drift),
        count_pairs("config_drift", config_drift),
        count_pairs("type_drift", type_drift),
        count_pairs("diagnostics", diag),
    ]


def slice_list(con: duckdb.DuckDBPyConnection, config: Config, limit: int) -> list[str]:
    domains = find_domains(con, config)
    if not domains:
        raise GraphError("no domains found, set domain_roots in atlas.toml")
    lines: list[str] = []
    for name, spread in sorted(domains.items()):
        scope = [f"{root}/{name}" for root in spread]
        routes = con.execute(
            "SELECT count(*) FROM api_edges WHERE side = 'backend'"
            " AND in_scope(file, ?::VARCHAR[])",
            [scope],
        ).fetchone()
        n_routes = routes[0] if routes else 0
        files = sum(f for f, _ in spread.values())
        loc = sum(n for _, n in spread.values())
        lines.append(f"{name} roots={len(spread)} files={files} loc={loc} routes={n_routes}")
    return clip(f"Domains ({len(lines)})", lines, limit)


def slice_lines(
    con: duckdb.DuckDBPyConnection, config: Config, domain: str, limit: int
) -> list[str]:
    spread = find_domains(con, config).get(domain)
    if spread is None:
        names = ", ".join(sorted(find_domains(con, config)))
        raise GraphError(f"unknown domain {domain}. Known: {names}")
    scope = [f"{root}/{domain}" for root in spread]
    files = [f"{root}/{domain} files={n} loc={loc}" for root, (n, loc) in spread.items()]
    out = [f"slice {domain}", *clip("Files", files, limit)]
    out += routes_section(con, scope, limit)
    out += env_section(con, scope, limit)
    out += boundary_section(con, scope, limit)
    out += health_lines(con, scope)
    out.extend(intelligence.context_footer(con, scope))
    return out
