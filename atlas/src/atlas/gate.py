import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import duckdb

from atlas import report, vcs
from atlas.db import connect
from atlas.ingest import shell


class GateError(Exception):
    pass


@dataclass(frozen=True)
class GateRow:
    metric: str
    before: int
    after: int
    delta: int
    failed: bool


@dataclass(frozen=True)
class GateResult:
    passed: bool
    rows: list[GateRow]
    markdown: str


def baseline_counts(
    root: Path,
    baseline_ref: str,
    deep: bool,
    sync_fn: Callable[[Path, Path, bool], duckdb.DuckDBPyConnection],
) -> dict[str, int]:
    verify = shell.run_result(["git", "rev-parse", "--verify", baseline_ref], root)
    if verify.returncode != 0:
        raise GateError(f"baseline ref {baseline_ref!r} not found")
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        ws = tmp_path / "base_ws"
        ws_data = tmp_path / "base_data"
        vcs.must_run(["git", "worktree", "add", "--detach", str(ws), baseline_ref], root)
        try:
            con = sync_fn(ws, ws_data, deep)
            try:
                return report.count_map(con)
            finally:
                con.close()
        finally:
            shell.run_result(["git", "worktree", "remove", "--force", str(ws)], root)


def format_markdown(rows: list[GateRow]) -> str:
    lines = [
        "| Metric | Baseline | Current | Delta | Status |",
        "| :--- | ---: | ---: | ---: | :--- |",
    ]
    for row in rows:
        sign = "+" if row.delta > 0 else ""
        status = "FAIL" if row.failed else ("IMPROVED" if row.delta < 0 else "OK")
        lines.append(
            f"| {row.metric} | {row.before} | {row.after} | {sign}{row.delta} | {status} |"
        )
    return "\n".join(lines)


def run_gate(
    root: Path,
    data: Path,
    baseline_ref: str,
    sync_fn: Callable[[Path, Path, bool], duckdb.DuckDBPyConnection],
    deep: bool = False,
) -> GateResult:
    root, data = root.resolve(), data.resolve()
    db_path = data / "world.duckdb"
    if not deep and db_path.is_file():
        existing = connect(db_path)
        try:
            deep = report.scalar(existing, "SELECT count(*) FROM symbols") > 0
        finally:
            existing.close()
    old = report.families(baseline_counts(root, baseline_ref, deep, sync_fn))
    con = sync_fn(root, data, deep)
    try:
        new = report.families(report.count_map(con))
    finally:
        con.close()
    rows: list[GateRow] = []
    for metric in sorted(set(old) | set(new)):
        before, after = old.get(metric, 0), new.get(metric, 0)
        failed = after > before or (metric == "stale_intent" and after > 0)
        rows.append(GateRow(metric, before, after, after - before, failed))
    return GateResult(
        passed=not any(r.failed for r in rows),
        rows=rows,
        markdown=format_markdown(rows),
    )
