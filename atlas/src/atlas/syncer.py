import os
import time
from pathlib import Path

import duckdb
import typer

from atlas.config import load_config, load_ui_threshold_overrides
from atlas.db import connect, reset
from atlas.export_ui import UiExportOptions, export_ui_snapshot
from atlas.ingest import (
    accessibility,
    backend,
    cochange,
    config_drift,
    contracts,
    coverage,
    docs,
    duplicates,
    frontend,
    functions,
    imports_py,
    imports_ts,
    infra,
    intent,
    linters,
    performance,
    prod_errors,
    scip,
    security,
)
from atlas.snapshots import collect_git_info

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


def sync_db(
    root: Path, data: Path, echo: bool, deep: bool, force: bool = False
) -> duckdb.DuckDBPyConnection:
    start = time.monotonic()
    root = root.resolve()
    data = data.resolve()
    config = load_config(root)
    con = connect(data / "world.duckdb")
    reset(con)
    backend.ingest(con, root, config)
    frontend.ingest(con, root, config)
    infra.ingest(con, root, config)
    imports_py.ingest(con, root, config)
    imports_ts.ingest(con, root, config)
    clones = duplicates.ingest(con, root, config, data)
    funcs = functions.ingest(con, root, config)
    lint = linters.ingest(con, root, config)
    scip_seconds = 0.0
    scip_notes: list[str] = []
    if deep:
        gate = scip.Gate.open(data / "meta.json", force)
        *_, scip_seconds, scip_notes = scip.ingest(con, root, config, data / "scip", gate)
    doc_rows = docs.ingest(con, root, config)
    config_rows = config_drift.ingest(con, root, config)
    contract_rows = contracts.ingest(con, root, config)
    cochange_rows = cochange.ingest(con, root, config)
    coverage_rows = coverage.ingest(con, root, config)
    intent_rows = intent.ingest(con, root, data)
    sec_rows = security.ingest(con, root, config)
    perf_rows = performance.ingest(con, root, config)
    a11y_rows = accessibility.ingest(con, root, config)
    prod_rows = prod_errors.ingest(con, root, config, data)
    git_info = collect_git_info(root)
    ui_path = export_ui_snapshot(
        con,
        data,
        deep,
        repo_name=root.name,
        options=UiExportOptions(
            git=git_info.model_dump() if git_info is not None else None,
            hotspot_min_score=config.hotspot_min_score,
            ignore_routes=config.ignore_routes,
            thresholds=load_ui_threshold_overrides(root),
        ),
    )
    if git_info is not None:
        snap_ui = data / "snapshots" / git_info.sha / "ui.json"
        if not git_info.dirty or not snap_ui.is_file():
            snap_ui.parent.mkdir(parents=True, exist_ok=True)
            temp_ui = snap_ui.with_name("ui.json.tmp")
            temp_ui.write_bytes(ui_path.read_bytes())
            os.replace(temp_ui, snap_ui)
    if echo:
        _echo_summary(
            con,
            lint,
            {
                "duplicates": clones,
                "functions": funcs,
                "doc_refs": doc_rows,
                "config_refs": config_rows,
                "api_contracts": contract_rows,
                "cochange": cochange_rows,
                "test_coverage": coverage_rows,
                "intent_notes": intent_rows,
                "security_issues": sec_rows,
                "perf_issues": perf_rows,
                "a11y_issues": a11y_rows,
                "prod_errors": prod_rows,
            },
            (deep, scip_seconds, time.monotonic() - start, scip_notes),
        )
    return con


def _echo_summary(
    con: duckdb.DuckDBPyConnection,
    lint: linters.LintResult,
    counts: dict[str, int],
    meta: tuple[bool, float, float, list[str]],
) -> None:
    deep, scip_seconds, elapsed, scip_notes = meta
    for table, count in con.execute(TABLE_COUNTS).fetchall():
        typer.echo(f"{table}: {count}")
    if deep:
        for table, count in con.execute(DEEP_COUNTS).fetchall():
            typer.echo(f"{table}: {count}")
        for note in scip_notes:
            typer.echo(note)
        typer.echo(f"scip: {scip_seconds:.1f}s")
    typer.echo(f"skipped linters: {', '.join(lint.skipped) or 'none'}")
    if lint.failed:
        typer.echo(f"failed linters: {', '.join(lint.failed)}")
    for key, val in counts.items():
        typer.echo(f"{key}: {val}")
    typer.echo(f"elapsed: {elapsed:.1f}s")
