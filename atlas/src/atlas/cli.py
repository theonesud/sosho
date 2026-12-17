import json
import shutil
from collections.abc import Callable
from pathlib import Path
from typing import Annotated

import duckdb
import typer

from atlas import (
    codemod,
    explore,
    export_ui,
    gate,
    graph,
    intelligence,
    mcp_server,
    openapi_sync,
    report,
    snapshots,
    syncer,
    vcs,
)
from atlas.config import load_config
from atlas.db import connect, snapshot_symbols
from atlas.ingest import (
    duplicates,
    imports_ts,
    linters,
    scip,
)

app = typer.Typer(no_args_is_help=True)

MAX_QUERY_ROWS = 200
TABLE_COUNTS = (
    "SELECT 'api_edges', count(*) FROM api_edges UNION ALL "
    "SELECT 'env_vars', count(*) FROM env_vars UNION ALL "
    "SELECT 'infra_wiring', count(*) FROM infra_wiring UNION ALL "
    "SELECT 'diagnostics', count(*) FROM diagnostics UNION ALL "
    "SELECT 'modules', count(*) FROM modules UNION ALL "
    "SELECT 'module_edges', count(*) FROM module_edges"
)
DEEP_COUNTS = (
    "SELECT 'symbols', count(*) FROM symbols UNION ALL "
    "SELECT 'symbol_refs', count(*) FROM symbol_refs"
)


def default_root() -> Path:
    out = linters.run(["git", "rev-parse", "--show-toplevel"], Path.cwd()).strip()
    return Path(out) if out else Path.cwd()


RootOpt = Annotated[Path | None, typer.Option("--root", help="Repo root (default: git top).")]
DataOpt = Annotated[Path, typer.Option("--data", help="Data directory.")]


def fail(message: str) -> typer.Exit:
    typer.echo(f"error: {message}", err=True)
    return typer.Exit(2)


def sync_db(
    root: Path, data: Path, echo: bool, deep: bool, force: bool = False
) -> duckdb.DuckDBPyConnection:
    try:
        return syncer.sync_db(root, data, echo=echo, deep=deep, force=force)
    except RuntimeError as error:
        raise fail(str(error)) from error


LOCATED = ("API drift", "Env drift", "Dead symbols", "Docs drift", "Config drift")


def section(title: str, counts: list[tuple[str, int]], rows: list[report.Row], limit: int) -> None:
    typer.echo(f"== {title} ==")
    for key, count in counts:
        typer.echo(f"{key}: {count}")
    located = title in LOCATED
    for row in rows[:limit]:
        typer.echo(report.format_row(row, located))
    if len(rows) > limit:
        typer.echo(f"... {len(rows) - limit} more")


@app.command(help="Rebuild the database from the repository.")
def sync(
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
    deep: Annotated[bool, typer.Option(help="Also build the SCIP symbol graph.")] = False,
    force: Annotated[bool, typer.Option(help="With --deep, reindex every project.")] = False,
) -> None:
    sync_db(root or default_root(), data, echo=True, deep=deep, force=force).close()


@app.command(help="Print API drift, env drift, and tightening summary.")
def audit(
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
    save: Annotated[str | None, typer.Option(help="Write counts to <data>/NAME.json.")] = None,
    limit: int = 40,
) -> None:
    path = data / "world.duckdb"
    if not path.is_file():
        raise fail("no database found, run atlas sync first")
    con = duckdb.connect(str(path), read_only=True)
    try:
        counts = report.count_map(con)
        api = [(k, v) for k, v in counts.items() if k.startswith("api_drift.")]
        env = [(k, v) for k, v in counts.items() if k.startswith("env_drift.")]
        diag = [(k, v) for k, v in counts.items() if k.startswith("diagnostics.")]
        section("API drift", api, report.rows(con, report.API_SQL), limit)
        section("Env drift", env, report.rows(con, report.ENV_SQL), limit)
        section("Tightening summary", diag, report.rows(con, report.TIGHT_SQL), limit)
        arch = [(k, v) for k, v in counts.items() if k.startswith("arch_violations.")]
        cycles = [("cycles", counts["cycles"])]
        section("Cycles", cycles, report.rows(con, report.CYCLES_SQL, " ORDER BY 1"), limit)
        metrics = report.rows(con, report.METRICS_SQL, report.METRICS_ORDER)
        section("Module metrics", [("god_modules", counts["god_modules"])], metrics, limit)
        section("Architecture", arch, report.rows(con, report.ARCH_SQL), limit)
        dead = [(k, v) for k, v in counts.items() if k.startswith("dead_symbols")]
        section("Dead symbols", dead, report.rows(con, report.DEAD_SQL), limit)
        dups = [("duplicates", counts["duplicates"])]
        section("Duplicates", dups, report.rows(con, report.DUP_SQL, report.DUP_ORDER), limit)
        cx = [(k, v) for k, v in counts.items() if k.startswith("complexity.")]
        cx_rows = report.rows(con, report.COMPLEXITY_SQL, report.COMPLEXITY_ORDER)
        section("Complexity", cx, cx_rows, limit)
        tests = [(k, v) for k, v in counts.items() if k.startswith("untested.")]
        tests += [(k, v) for k, v in counts.items() if k == "test_only"]
        section("Tests", tests, report.rows(con, report.TEST_ONLY_SQL), limit)
        docs_drift = [(k, v) for k, v in counts.items() if k.startswith("doc_drift.")]
        section("Docs drift", docs_drift, report.rows(con, report.DOC_SQL), limit)
        if not report.scalar(con, "SELECT count(*) FROM symbols"):
            typer.echo("symbol checks need atlas sync --deep")
        cfg = [(k, v) for k, v in counts.items() if k.startswith("config_drift.")]
        section("Config drift", cfg, report.rows(con, report.CONFIG_SQL), limit)
        types = [(k, v) for k, v in counts.items() if k.startswith("type_drift.")]
        section("Type drift", types, report.rows(con, report.TYPE_SQL), limit)
        if "stale_intent" in counts:
            section(
                "Stale intent",
                [("stale_intent", counts["stale_intent"])],
                report.rows(con, report.STALE_INTENT_SQL, " ORDER BY 1"),
                limit,
            )
    finally:
        con.close()
    if save:
        report.save(data / f"{save}.json", counts)


@app.command(help="Sync, then compare counts with a saved baseline.")
def compare(
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
    baseline: str = "baseline",
    deep: Annotated[bool, typer.Option(help="Also build the SCIP symbol graph.")] = False,
    force: Annotated[bool, typer.Option(help="With --deep, reindex every project.")] = False,
) -> None:
    path = data / f"{baseline}.json"
    if not path.is_file():
        raise fail(f"baseline {path} not found, run atlas audit --save {baseline} first")
    old = report.load(path)
    con = sync_db(root or default_root(), data, echo=False, deep=deep, force=force)
    try:
        new = report.count_map(con)
    finally:
        con.close()
    skipped = []
    if ("dead_symbols" in old) != ("dead_symbols" in new):
        skipped = sorted({k for k in (*old, *new) if report.is_deep_key(k)})
        old = {k: v for k, v in old.items() if k not in skipped}
        new = {k: v for k, v in new.items() if k not in skipped}
    detail = {k for k in (*old, *new) if "." in k}
    rose = False
    for key in sorted(detail):
        before, after = old.get(key, 0), new.get(key, 0)
        if before != after:
            typer.echo(f"{key}: {before} -> {after}")
        rose = rose or after > before
    if skipped:
        typer.echo(f"skipped deep-only keys: {', '.join(skipped)}")
    before_totals, after_totals = report.families(old), report.families(new)
    for family in sorted(set(before_totals) | set(after_totals)):
        before, after = before_totals.get(family, 0), after_totals.get(family, 0)
        typer.echo(f"{family}: {before} -> {after}")
        rose = rose or after > before
    if rose:
        raise typer.Exit(1)


@app.command(help="Run read-only SQL against the database.")
def query(sql: str, data: DataOpt = Path(".atlas")) -> None:
    path = data / "world.duckdb"
    if not path.is_file():
        raise fail("no database found, run atlas sync first")
    con = duckdb.connect(str(path), read_only=True)
    try:
        cursor = con.execute(sql)
        header = [column[0] for column in cursor.description or []]
        found = cursor.fetchall()
    except duckdb.Error as error:
        raise fail(str(error)) from error
    finally:
        con.close()
    typer.echo("\t".join(header))
    for found_row in found[:MAX_QUERY_ROWS]:
        typer.echo("\t".join(str(item) for item in found_row))
    if len(found) > MAX_QUERY_ROWS:
        typer.echo(f"... {len(found) - MAX_QUERY_ROWS} more")


LimitOpt = Annotated[int, typer.Option(help="Max lines per section.")]


def read_graph(data: Path, build: Callable[[duckdb.DuckDBPyConnection], list[str]]) -> None:
    try:
        con = graph.open_db(data / "world.duckdb")
        try:
            lines = build(con)
        finally:
            con.close()
    except graph.GraphError as error:
        raise fail(str(error)) from error
    typer.echo("\n".join(lines))


@app.command(help="Print a dense map of units, hot spots, routes, and dead code.")
def map(
    subdir: Annotated[str | None, typer.Argument(help="Limit output to paths under it.")] = None,
    data: DataOpt = Path(".atlas"),
    limit: LimitOpt = 15,
) -> None:
    read_graph(data, lambda con: graph.map_lines(con, subdir, limit))


@app.command(help="Show what an edit reaches, from backend through HTTP to frontend.")
def blast(
    target: Annotated[str, typer.Argument(help="path, path:Name, or a bare symbol name.")],
    data: DataOpt = Path(".atlas"),
    depth: Annotated[int, typer.Option(help="Caller hops to walk.")] = 3,
    limit: LimitOpt = 40,
) -> None:
    read_graph(data, lambda con: graph.blast_lines(con, target, depth, limit))


@app.command(help="List domains, or print one domain with routes, env, edges, and health.")
def slice(
    domain: Annotated[str | None, typer.Argument(help="Domain name.")] = None,
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
    limit: LimitOpt = 15,
) -> None:
    config = load_config((root or default_root()).resolve())

    def build(con: duckdb.DuckDBPyConnection) -> list[str]:
        if domain is None:
            return graph.slice_list(con, config, limit)
        return graph.slice_lines(con, config, domain, limit)

    read_graph(data, build)


@app.command(help="Check required and optional Atlas tools.")
def doctor() -> None:
    required = (
        ("git", shutil.which("git") is not None, "install git"),
        ("pyrefly", scip.PYREFLY.is_file(), "run: uv sync --project atlas"),
        ("depcruise", imports_ts.DEPCRUISE.is_file(), "run: pnpm --dir atlas install"),
        ("jscpd", duplicates.JSCPD.is_file(), "run: pnpm --dir atlas install"),
        ("scip-typescript", scip.SCIP_TS.is_file(), "run: pnpm --dir atlas install"),
        ("tsx", codemod.TSX.is_file(), "run: pnpm --dir atlas install"),
        ("ast-grep", codemod.AST_GREP.is_file(), "run: pnpm --dir atlas install"),
        ("openapi-ts", openapi_sync.OPENAPI_TS.is_file(), "run: pnpm --dir atlas install"),
    )
    optional = (
        ("jj", shutil.which("jj") is not None, "optional transactional VCS (falls back to git)"),
        ("ruff", shutil.which("ruff") is not None, "optional Python linter"),
        ("deptry", shutil.which("deptry") is not None, "optional Python dependency linter"),
        ("knip", shutil.which("knip") is not None, "optional TypeScript dead code linter"),
    )
    missing = False
    for name, ok, hint in required:
        typer.echo(f"{name}: {'ok' if ok else f'missing ({hint})'}")
        missing = missing or not ok
    for name, ok, hint in optional:
        typer.echo(f"{name}: {'ok' if ok else f'missing ({hint})'}")
    if missing:
        raise typer.Exit(1)


@app.command(help="Save a VCS snapshot, baseline counts, and symbol snapshot.")
def checkpoint(
    label: Annotated[str, typer.Argument(help="Checkpoint label.")] = "last",
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
    deep: Annotated[bool, typer.Option(help="Also build the SCIP symbol graph.")] = False,
) -> None:
    repo = (root or default_root()).resolve()
    data_dir = data.resolve()
    try:
        cp = vcs.create_checkpoint(repo, data_dir, label)
    except vcs.VcsError as error:
        raise fail(str(error)) from error
    db_path = data_dir / "world.duckdb"
    if not db_path.is_file():
        con = sync_db(repo, data_dir, echo=False, deep=deep)
    else:
        con = connect(db_path)
    try:
        counts = report.count_map(con)
        snapped = snapshot_symbols(con)
    finally:
        con.close()
    report.save(data_dir / "baseline.json", counts)
    if label != "last":
        report.save(data_dir / f"{label}.json", counts)
    typer.echo(f"checkpoint {cp.label} ({cp.backend}): {cp.ref}")
    typer.echo(f"symbols_prev: {snapped}")


@app.command(help="Restore the working tree to a saved checkpoint.")
def rollback(
    label: Annotated[str, typer.Argument(help="Checkpoint label.")] = "last",
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
) -> None:
    repo = (root or default_root()).resolve()
    data_dir = data.resolve()
    try:
        cp = vcs.restore_checkpoint(repo, data_dir, label)
    except vcs.VcsError as error:
        raise fail(str(error)) from error
    typer.echo(f"restored {cp.label} ({cp.backend}): {cp.ref}")


@app.command(
    "codemod",
    context_settings={"allow_extra_args": True, "ignore_unknown_options": True},
    help="Run a programmatic codemod inside a transactional snapshot.",
)
def codemod_cmd(
    ctx: typer.Context,
    script: Annotated[Path, typer.Argument(help="Path to .py, .ts, or .yml codemod.")],
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
) -> None:
    raw_args = list(ctx.args)
    dry_run = "--dry-run" in raw_args
    auto_rollback = "--auto-rollback" in raw_args
    extra = tuple(a for a in raw_args if a not in ("--dry-run", "--auto-rollback"))
    repo = (root or default_root()).resolve()
    data_dir = data.resolve()
    deep = False
    if (data_dir / "world.duckdb").is_file():
        con = connect(data_dir / "world.duckdb")
        try:
            deep = report.scalar(con, "SELECT count(*) FROM symbols") > 0
        finally:
            con.close()
    opts = codemod.CodemodOpts(dry_run=dry_run, auto_rollback=auto_rollback, deep=deep, args=extra)
    try:
        res = codemod.run_codemod(
            repo,
            data_dir,
            script,
            lambda r, d, is_deep: sync_db(r, d, echo=False, deep=is_deep),
            opts,
        )
    except (codemod.CodemodError, vcs.VcsError) as error:
        raise fail(str(error)) from error
    if res.diff_lines:
        typer.echo("== Symbol diff ==")
        for line in res.diff_lines:
            typer.echo(line)
    if res.delta_lines:
        typer.echo("== Metric deltas ==")
        for line in res.delta_lines:
            typer.echo(line)
    if res.stderr.strip() and not res.ok:
        typer.echo(res.stderr.strip(), err=True)
    typer.echo(f"codemod {res.reason} (rolled_back={res.rolled_back})")
    if not res.ok:
        raise typer.Exit(1)


@app.command("sync-contracts", help="Export OpenAPI, regenerate TypeScript client, and run tsc.")
def sync_contracts_cmd(
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
) -> None:
    repo = (root or default_root()).resolve()
    data_dir = data.resolve()
    config = load_config(repo)
    try:
        ok, lines = openapi_sync.sync_contracts(repo, data_dir, config)
    except openapi_sync.SyncError as error:
        raise fail(str(error)) from error
    for line in lines:
        typer.echo(line)
    if not ok:
        raise typer.Exit(1)
    typer.echo("sync-contracts: ok")


@app.command(help="Show intent notes and git co-change partners for a file or symbol.")
def why(
    target: Annotated[str, typer.Argument(help="File path or path:Symbol.")],
    data: DataOpt = Path(".atlas"),
    limit: LimitOpt = 15,
) -> None:
    db_path = data / "world.duckdb"
    if not db_path.is_file():
        raise fail("no database found, run atlas sync first")
    con = duckdb.connect(str(db_path), read_only=True)
    try:
        lines = intelligence.why_lines(con, target, limit)
    finally:
        con.close()
    typer.echo("\n".join(lines))


@app.command(help="Rank top refactor targets by churn, coupling, lint, and coverage.")
def hotspots(
    data: DataOpt = Path(".atlas"),
    limit: LimitOpt = 15,
) -> None:
    db_path = data / "world.duckdb"
    if not db_path.is_file():
        raise fail("no database found, run atlas sync first")
    con = duckdb.connect(str(db_path), read_only=True)
    try:
        lines = intelligence.hotspots_lines(con, limit)
    finally:
        con.close()
    typer.echo("\n".join(lines))


@app.command("test-affected", help="List or run tests affected by uncommitted changes.")
def affected_tests_cmd(
    base: Annotated[str, typer.Option(help="Git base ref for diff.")] = "HEAD",
    run_tests: Annotated[bool, typer.Option("--run", help="Run affected pytest targets.")] = False,
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
) -> None:
    repo = (root or default_root()).resolve()
    db_path = data / "world.duckdb"
    if not db_path.is_file():
        raise fail("no database found, run atlas sync first")
    con = duckdb.connect(str(db_path), read_only=True)
    try:
        py_tests, ts_tests = intelligence.affected_tests(con, repo, base)
    finally:
        con.close()
    typer.echo(f"affected_py: {len(py_tests)}")
    for item in py_tests:
        typer.echo(f"  {item}")
    typer.echo(f"affected_ts: {len(ts_tests)}")
    for item in ts_tests:
        typer.echo(f"  {item}")
    if run_tests and (py_tests or ts_tests):
        rc, out, err = intelligence.run_affected(repo, load_config(repo), py_tests, ts_tests)
        if out:
            typer.echo(out, nl=False)
        if err:
            typer.echo(err, err=True, nl=False)
        if rc != 0:
            raise typer.Exit(rc)


@app.command("mcp", help="Run the Atlas MCP server over stdio.")
def mcp_cmd() -> None:
    mcp_server.serve()


explore_app = typer.Typer(help="Run parallel speculative refactors in isolated workspaces.")
app.add_typer(explore_app, name="explore")


@explore_app.command("init", help="Create isolated sibling workspaces from the current commit.")
def explore_init(
    names: Annotated[list[str], typer.Argument(help="Workspace names (at least two).")],
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
) -> None:
    repo = (root or default_root()).resolve()
    try:
        created = explore.init_workspaces(repo, data.resolve(), names)
    except (explore.ExploreError, vcs.VcsError) as error:
        raise fail(str(error)) from error
    for name, ws in created:
        typer.echo(f"{name}: {ws}")


@explore_app.command("compare", help="Sync and score all active explore workspaces.")
def explore_compare(
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
    deep: Annotated[bool, typer.Option(help="Also build the SCIP symbol graph.")] = False,
    run_tests: Annotated[bool, typer.Option("--run-tests", help="Run affected tests.")] = False,
) -> None:
    repo = (root or default_root()).resolve()
    try:
        scores = explore.compare_workspaces(
            repo,
            data.resolve(),
            lambda r, d, is_deep: sync_db(r, d, echo=False, deep=is_deep),
            deep=deep,
            run_tests=run_tests,
        )
    except explore.ExploreError as error:
        raise fail(str(error)) from error
    for score in scores:
        status = "PASS" if score.passed else f"FAIL ({','.join(score.failures)})"
        typer.echo(
            f"{score.name} {status} coupling={score.coupling}"
            f" dead={score.dead_symbols} diff={score.symbol_diff}"
        )


@explore_app.command("promote", help="Apply the winning workspace to the main tree and clean up.")
def explore_promote(
    winner: Annotated[str, typer.Argument(help="Winning workspace name.")],
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
) -> None:
    repo = (root or default_root()).resolve()
    try:
        name = explore.promote_workspace(repo, data.resolve(), winner)
    except (explore.ExploreError, vcs.VcsError) as error:
        raise fail(str(error)) from error
    typer.echo(f"promoted: {name}")


@app.command("export-ui", help="Write ui.json snapshot from the existing database.")
def export_ui_cmd(data: DataOpt = Path(".atlas")) -> None:
    path = data / "world.duckdb"
    if not path.is_file():
        raise fail("no database found, run atlas sync first")
    con = duckdb.connect(str(path), read_only=True)
    try:
        deep = report.scalar(con, "SELECT count(*) FROM symbols") > 0
        out = export_ui.export_ui_snapshot(con, data.resolve(), deep)
    finally:
        con.close()
    typer.echo(f"exported: {out}")


@app.command("gate", help="Fail only if metrics regress relative to a baseline Git ref.")
def gate_cmd(
    baseline: Annotated[str, typer.Option(help="Baseline Git ref.")] = "HEAD",
    deep: Annotated[bool, typer.Option(help="Also build the SCIP symbol graph.")] = False,
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
) -> None:
    repo = (root or default_root()).resolve()
    try:
        res = gate_mod(repo, data.resolve(), baseline, deep)
    except (gate.GateError, vcs.VcsError) as error:
        raise fail(str(error)) from error
    typer.echo(res.markdown)
    if not res.passed:
        raise typer.Exit(1)


def gate_mod(repo: Path, data_dir: Path, baseline: str, deep: bool) -> gate.GateResult:
    return gate.run_gate(
        repo,
        data_dir,
        baseline,
        lambda r, d, is_deep: sync_db(r, d, echo=False, deep=is_deep),
        deep=deep,
    )


snapshot_app = typer.Typer(
    help="Save, list, and compare Atlas UI snapshots linked to Git.",
    no_args_is_help=True,
)
app.add_typer(snapshot_app, name="snapshot")


@snapshot_app.command("save", help="Save a timestamped UI snapshot linked to Git.")
def snapshot_save(
    label: Annotated[str, typer.Option("--label", help="Optional snapshot label.")] = "",
    sync: Annotated[bool, typer.Option("--sync", help="Run atlas sync before saving.")] = False,
    deep: Annotated[bool, typer.Option(help="Include SCIP symbol graph when syncing.")] = True,
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
) -> None:
    repo = (root or default_root()).resolve()
    resolved_data = data.resolve()
    if sync:
        con = sync_db(repo, resolved_data, echo=False, deep=deep)
        con.close()
    try:
        meta = snapshots.save_snapshot(repo, resolved_data, label=label)
    except snapshots.SnapshotError as error:
        raise fail(str(error)) from error
    sha = meta.git.short_sha if meta.git else "nogit"
    suffix = f" {meta.label}" if meta.label else ""
    typer.echo(f"{meta.id} {sha}{suffix}")


@snapshot_app.command("list", help="List saved UI snapshots.")
def snapshot_list(data: DataOpt = Path(".atlas")) -> None:
    try:
        items = snapshots.list_snapshots(data.resolve())
    except snapshots.SnapshotError as error:
        raise fail(str(error)) from error
    for item in items:
        sha = item.git.short_sha if item.git else "nogit"
        suffix = f" {item.label}" if item.label else ""
        typer.echo(f"{item.id} {sha} {item.created_at}{suffix}")


@snapshot_app.command("diff", help="Compare metric counts between two saved snapshots.")
def snapshot_diff(
    before_id: Annotated[str, typer.Argument(help="Baseline snapshot id.")],
    after_id: Annotated[str, typer.Argument(help="Target snapshot id.")],
    data: DataOpt = Path(".atlas"),
) -> None:
    try:
        deltas = snapshots.diff_snapshots(data.resolve(), before_id, after_id)
    except snapshots.SnapshotError as error:
        raise fail(str(error)) from error
    for row in deltas:
        if row.delta != 0:
            sign = "+" if row.delta > 0 else ""
            typer.echo(f"{row.key}: {row.before} -> {row.after} ({sign}{row.delta})")


@snapshot_app.command("delete", help="Delete a saved UI snapshot.")
def snapshot_delete(
    snap_id: Annotated[str, typer.Argument(help="Snapshot id to delete.")],
    data: DataOpt = Path(".atlas"),
) -> None:
    try:
        snapshots.delete_snapshot(data.resolve(), snap_id)
    except snapshots.SnapshotError as error:
        raise fail(str(error)) from error
    typer.echo(f"deleted: {snap_id}")


@snapshot_app.command("commits", help="List recent Git commits with snapshot cache status.")
def snapshot_commits(
    limit: Annotated[int, typer.Option(help="Maximum number of commits to list.")] = 50,
    as_json: Annotated[bool, typer.Option("--json", help="Print JSON output.")] = False,
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
) -> None:
    repo = (root or default_root()).resolve()
    items = snapshots.list_git_commits(repo, data.resolve(), limit=limit)
    if as_json:
        typer.echo(json.dumps({"commits": [item.model_dump() for item in items]}))
        return
    for item in items:
        mark = "*" if item.cached else " "
        typer.echo(f"{mark} {item.short_sha} {item.committed_at} {item.subject}")


@snapshot_app.command("capture", help="Build and cache a UI snapshot for a Git commit.")
def snapshot_capture(
    ref: Annotated[str, typer.Argument(help="Git commit SHA or ref.")],
    deep: Annotated[bool, typer.Option(help="Include SCIP symbol graph when syncing.")] = True,
    root: RootOpt = None,
    data: DataOpt = Path(".atlas"),
) -> None:
    repo = (root or default_root()).resolve()
    try:
        out = snapshots.capture_commit_snapshot(
            repo,
            data.resolve(),
            ref,
            lambda r, d, is_deep: sync_db(r, d, echo=False, deep=is_deep),
            deep=deep,
        )
    except snapshots.SnapshotError as error:
        raise fail(str(error)) from error
    typer.echo(str(out))
