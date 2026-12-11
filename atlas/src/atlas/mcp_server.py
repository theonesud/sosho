from pathlib import Path

import duckdb
from fastmcp import FastMCP

from atlas import codemod, graph, intelligence, report
from atlas.config import load_config
from atlas.ingest import shell
from atlas.syncer import sync_db

MAX_QUERY_ROWS = 200


def repo_root(root: str | None) -> Path:
    if root:
        return Path(root).resolve()
    out = shell.run(["git", "rev-parse", "--show-toplevel"], Path.cwd()).strip()
    return Path(out).resolve() if out else Path.cwd().resolve()


def sync_repo(root: Path, data: Path, deep: bool) -> duckdb.DuckDBPyConnection:
    return sync_db(root, data, echo=False, deep=deep)


def atlas_audit(data: str = ".atlas", limit: int = 40) -> str:
    """Return full-stack drift and tightening counts from the Atlas database."""
    db_path = Path(data) / "world.duckdb"
    if not db_path.is_file():
        return "error: no database found, run atlas sync first"
    con = duckdb.connect(str(db_path), read_only=True)
    try:
        counts = report.count_map(con)
        lines = [f"{k}: {counts[k]}" for k in sorted(counts)]
        api_rows = report.rows(con, report.API_SQL)[:limit]
        env_rows = report.rows(con, report.ENV_SQL)[:limit]
        if api_rows:
            lines.append("== API drift ==")
            lines.extend(report.format_row(r, True) for r in api_rows)
        if env_rows:
            lines.append("== Env drift ==")
            lines.extend(report.format_row(r, True) for r in env_rows)
        return "\n".join(lines)
    finally:
        con.close()


def atlas_map(subdir: str | None = None, data: str = ".atlas", limit: int = 15) -> str:
    """Print units, hot spots, routes, entry points, and drift for deep data."""
    con = graph.open_db(Path(data) / "world.duckdb")
    try:
        return "\n".join(graph.map_lines(con, subdir, limit))
    finally:
        con.close()


def atlas_slice(
    domain: str | None = None,
    root: str | None = None,
    data: str = ".atlas",
    limit: int = 15,
) -> str:
    """List domains, or print routes, env, edges, and health for one domain."""
    config = load_config(repo_root(root))
    con = graph.open_db(Path(data) / "world.duckdb")
    try:
        lines = (
            graph.slice_list(con, config, limit)
            if domain is None
            else graph.slice_lines(con, config, domain, limit)
        )
        return "\n".join(lines)
    finally:
        con.close()


def atlas_blast(target: str, depth: int = 3, data: str = ".atlas", limit: int = 40) -> str:
    """Trace callers of a file, path:Name, or symbol across backend, HTTP, and frontend."""
    con = graph.open_db(Path(data) / "world.duckdb")
    try:
        return "\n".join(graph.blast_lines(con, target, depth, limit))
    finally:
        con.close()


def atlas_codemod(
    script: str,
    dry_run: bool = True,
    auto_rollback: bool = True,
    root: str | None = None,
    data: str = ".atlas",
) -> str:
    """Run a .py, .ts, or .yml codemod inside a transactional VCS snapshot."""
    opts = codemod.CodemodOpts(dry_run=dry_run, auto_rollback=auto_rollback)
    res = codemod.run_codemod(repo_root(root), Path(data), Path(script), sync_repo, opts)
    out = [f"codemod {res.reason} (ok={res.ok}, rolled_back={res.rolled_back})"]
    if res.diff_lines:
        out.append("== Symbol diff ==")
        out.extend(res.diff_lines)
    if res.delta_lines:
        out.append("== Metric deltas ==")
        out.extend(res.delta_lines)
    if res.stderr.strip() and not res.ok:
        out.append(res.stderr.strip())
    return "\n".join(out)


def atlas_verify(
    baseline: str = "baseline",
    deep: bool = False,
    root: str | None = None,
    data: str = ".atlas",
) -> str:
    """Sync database, compare counts against baseline, and list affected tests."""
    repo = repo_root(root)
    data_dir = Path(data)
    con = sync_repo(repo, data_dir, deep)
    try:
        new = report.count_map(con)
        py_tests, ts_tests = intelligence.affected_tests(con, repo)
    finally:
        con.close()
    lines: list[str] = []
    base_path = data_dir / f"{baseline}.json"
    if base_path.is_file():
        rose, deltas = codemod.compare_counts(report.load(base_path), new)
        lines.append(f"compare ({baseline}): {'REGRESSED' if rose else 'OK'}")
        lines.extend(deltas)
    else:
        lines.append(f"sync: ok (no {baseline}.json)")
    lines.append(f"affected_py: {len(py_tests)}")
    lines.extend(f"  {item}" for item in py_tests)
    lines.append(f"affected_ts: {len(ts_tests)}")
    lines.extend(f"  {item}" for item in ts_tests)
    return "\n".join(lines)


def atlas_query(sql: str, data: str = ".atlas") -> str:
    """Run read-only SQL against the Atlas DuckDB database."""
    db_path = Path(data) / "world.duckdb"
    if not db_path.is_file():
        return "error: no database found, run atlas sync first"
    con = duckdb.connect(str(db_path), read_only=True)
    try:
        cursor = con.execute(sql)
        header = [column[0] for column in cursor.description or []]
        found = cursor.fetchall()
    except duckdb.Error as error:
        return f"error: {error}"
    finally:
        con.close()
    lines = ["\t".join(header)]
    lines.extend("\t".join(str(item) for item in row) for row in found[:MAX_QUERY_ROWS])
    if len(found) > MAX_QUERY_ROWS:
        lines.append(f"... {len(found) - MAX_QUERY_ROWS} more")
    return "\n".join(lines)


def build_server() -> FastMCP:
    mcp = FastMCP("atlas")
    for fn in (
        atlas_audit,
        atlas_map,
        atlas_slice,
        atlas_blast,
        atlas_codemod,
        atlas_verify,
        atlas_query,
    ):
        mcp.tool(fn)
    return mcp


def serve() -> None:
    build_server().run()
