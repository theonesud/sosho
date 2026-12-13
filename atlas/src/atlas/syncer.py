import time
from pathlib import Path

import duckdb
import typer

from atlas.config import load_config
from atlas.db import connect, reset
from atlas.export_ui import export_ui_snapshot
from atlas.ingest import (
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
    scip,
)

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
    export_ui_snapshot(con, data, deep, repo_name=root.name)
    if echo:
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
        typer.echo(f"duplicates: {clones}")
        typer.echo(f"functions: {funcs}")
        typer.echo(f"doc_refs: {doc_rows}")
        typer.echo(f"config_refs: {config_rows}")
        typer.echo(f"api_contracts: {contract_rows}")
        typer.echo(f"cochange: {cochange_rows}")
        typer.echo(f"test_coverage: {coverage_rows}")
        typer.echo(f"intent_notes: {intent_rows}")
        typer.echo(f"elapsed: {time.monotonic() - start:.1f}s")
    return con
