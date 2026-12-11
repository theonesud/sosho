import shutil
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import duckdb
from pydantic import BaseModel, ConfigDict

from atlas import intelligence, report, vcs
from atlas.config import load_config
from atlas.db import connect
from atlas.ingest import shell
from atlas.ingest.files import copy_rows

EXPLORE_FILE = "explore.json"
HARD_GATES = ("api_drift", "env_drift", "cycles", "arch_violations", "stale_intent")


class ExploreError(Exception):
    pass


class ExploreStore(BaseModel):
    model_config = ConfigDict(extra="forbid")

    backend: str
    base_ref: str
    workspaces: dict[str, str] = {}
    branches: dict[str, str] = {}


@dataclass(frozen=True)
class WorkspaceScore:
    name: str
    passed: bool
    failures: list[str]
    coupling: int
    dead_symbols: int
    symbol_diff: int
    counts: dict[str, int]


@dataclass(frozen=True)
class ScoreCtx:
    base_counts: dict[str, int]
    sync_fn: Callable[[Path, Path, bool], duckdb.DuckDBPyConnection]
    deep: bool
    prev_symbols: list[tuple[object, ...]]
    run_tests: bool = False
    base_ref: str = "HEAD"


def load_store(data: Path) -> ExploreStore:
    path = data / EXPLORE_FILE
    if not path.is_file():
        raise ExploreError("no active explore session, run atlas explore init first")
    try:
        return ExploreStore.model_validate_json(path.read_text(encoding="utf-8"))
    except ValueError as error:
        raise ExploreError(f"corrupt explore store {path}: {error}") from error


def save_store(data: Path, store: ExploreStore) -> None:
    data.mkdir(parents=True, exist_ok=True)
    (data / EXPLORE_FILE).write_text(store.model_dump_json(indent=2) + "\n", encoding="utf-8")


def jj_init_or_fallback(
    root: Path, names: list[str]
) -> tuple[str, str, dict[str, str], dict[str, str]]:
    base_ref = vcs.must_run(["jj", "log", "-r", "@", "--no-graph", "-T", "commit_id"], root).strip()
    workspaces: dict[str, str] = {}
    for idx, name in enumerate(names):
        ws = root.parent / f"{root.name}-{name}"
        res = shell.run_result(["jj", "workspace", "add", str(ws), "--name", name, "-r", "@"], root)
        if res.returncode != 0:
            for done_name in names[:idx]:
                shell.run_result(["jj", "workspace", "forget", done_name], root)
                shutil.rmtree(root.parent / f"{root.name}-{done_name}", ignore_errors=True)
            return git_init_workspaces(root, names)
        workspaces[name] = str(ws)
    return "jj", base_ref, workspaces, {}


def git_init_workspaces(
    root: Path, names: list[str]
) -> tuple[str, str, dict[str, str], dict[str, str]]:
    base_ref = vcs.must_run(["git", "rev-parse", "HEAD"], root).strip()
    workspaces: dict[str, str] = {}
    branches: dict[str, str] = {}
    for name in names:
        ws = root.parent / f"{root.name}-{name}"
        branch = f"atlas-explore-{name}"
        vcs.must_run(["git", "worktree", "add", "-b", branch, str(ws), "HEAD"], root)
        workspaces[name] = str(ws)
        branches[name] = branch
    return "git", base_ref, workspaces, branches


def init_workspaces(root: Path, data: Path, names: list[str]) -> list[tuple[str, Path]]:
    root, data = root.resolve(), data.resolve()
    if len(names) < 2:
        raise ExploreError("provide at least two workspace names")
    for name in names:
        ws = root.parent / f"{root.name}-{name}"
        if ws.exists():
            raise ExploreError(f"workspace path already exists: {ws}")
    if vcs.detect_backend(root) == "jj":
        backend, base_ref, workspaces, branches = jj_init_or_fallback(root, names)
    else:
        backend, base_ref, workspaces, branches = git_init_workspaces(root, names)
    save_store(
        data,
        ExploreStore(backend=backend, base_ref=base_ref, workspaces=workspaces, branches=branches),
    )
    return [(name, Path(workspaces[name])) for name in names]


def score_workspace(name: str, ws: Path, ws_data: Path, ctx: ScoreCtx) -> WorkspaceScore:
    con = ctx.sync_fn(ws, ws_data, ctx.deep)
    try:
        raw_counts = report.count_map(con)
        ws_counts = report.families(raw_counts)
        coupling = report.scalar(
            con, "SELECT coalesce(sum(fan_in + fan_out), 0) FROM v_module_metrics"
        )
        dead = ws_counts.get("dead_symbols", 0)
        if ctx.prev_symbols:
            copy_rows(con, "symbols_prev", ctx.prev_symbols)
            sym_diff = report.scalar(con, "SELECT count(*) FROM v_symbol_diff")
        else:
            sym_diff = 0
        failures = [
            gate for gate in HARD_GATES if ws_counts.get(gate, 0) > ctx.base_counts.get(gate, 0)
        ]
        if ctx.run_tests:
            py_tests, ts_tests = intelligence.affected_tests(con, ws, base=ctx.base_ref)
            if py_tests or ts_tests:
                rc, _, _ = intelligence.run_affected(ws, load_config(ws), py_tests, ts_tests)
                if rc != 0:
                    failures.append("tests")
        return WorkspaceScore(
            name=name,
            passed=not failures,
            failures=failures,
            coupling=coupling,
            dead_symbols=dead,
            symbol_diff=sym_diff,
            counts=ws_counts,
        )
    finally:
        con.close()


def compare_workspaces(
    root: Path,
    data: Path,
    sync_fn: Callable[[Path, Path, bool], duckdb.DuckDBPyConnection],
    deep: bool = False,
    run_tests: bool = False,
) -> list[WorkspaceScore]:
    root, data = root.resolve(), data.resolve()
    store = load_store(data)
    db_path = data / "world.duckdb"
    con = connect(db_path) if db_path.is_file() else sync_fn(root, data, deep)
    try:
        base_counts = report.families(report.count_map(con))
        prev_symbols = con.execute("SELECT * FROM symbols").fetchall() if deep else []
    finally:
        con.close()
    ctx = ScoreCtx(base_counts, sync_fn, deep, prev_symbols, run_tests, store.base_ref)
    scores = [
        score_workspace(name, Path(ws_str), data / "explore" / name, ctx)
        for name, ws_str in store.workspaces.items()
    ]
    return sorted(
        scores,
        key=lambda s: (not s.passed, s.coupling, s.dead_symbols, s.symbol_diff, s.name),
    )


def promote_workspace(root: Path, data: Path, winner: str) -> str:
    root, data = root.resolve(), data.resolve()
    store = load_store(data)
    if winner not in store.workspaces:
        raise ExploreError(f"unknown workspace {winner!r}")
    ws = Path(store.workspaces[winner])
    if store.backend == "jj":
        vcs.must_run(["jj", "status"], ws)
        vcs.must_run(["jj", "squash", "--from", f"{winner}@", "--into", "@"], root)
        for name, ws_str in store.workspaces.items():
            vcs.must_run(["jj", "workspace", "forget", name], root)
            shutil.rmtree(ws_str, ignore_errors=True)
    else:
        diff = shell.run_result(["git", "diff", store.base_ref], ws).stdout
        if diff.strip():
            with tempfile.NamedTemporaryFile("w", suffix=".patch", delete=False) as handle:
                handle.write(diff)
                patch_path = Path(handle.name)
            try:
                vcs.must_run(["git", "apply", str(patch_path)], root)
            finally:
                patch_path.unlink(missing_ok=True)
        untracked = shell.run_result(["git", "ls-files", "-o", "--exclude-standard"], ws).stdout
        for rel in untracked.splitlines():
            if rel.strip():
                dest = root / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(ws / rel, dest)
        for name, ws_str in store.workspaces.items():
            vcs.must_run(["git", "worktree", "remove", "--force", ws_str], root)
            if name in store.branches:
                vcs.must_run(["git", "branch", "-D", store.branches[name]], root)
    (data / EXPLORE_FILE).unlink(missing_ok=True)
    return winner
