import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import duckdb

from atlas import report, vcs
from atlas.db import connect, snapshot_symbols
from atlas.ingest import shell

NODE_MODULES = Path(__file__).resolve().parents[2] / "node_modules"
TSX = NODE_MODULES / ".bin" / "tsx"
AST_GREP = NODE_MODULES / ".bin" / "ast-grep"


class CodemodError(Exception):
    pass


@dataclass(frozen=True)
class CodemodOpts:
    dry_run: bool = False
    auto_rollback: bool = False
    deep: bool = False
    args: tuple[str, ...] = ()


@dataclass(frozen=True)
class CodemodResult:
    ok: bool
    rolled_back: bool
    reason: str
    diff_lines: list[str]
    delta_lines: list[str]
    stdout: str
    stderr: str


def dispatch_command(script: Path, script_args: tuple[str, ...]) -> list[str]:
    suffix = script.suffix.lower()
    if suffix == ".py":
        return [sys.executable, str(script), *script_args]
    if suffix in (".ts", ".mts"):
        if not TSX.is_file():
            raise CodemodError("tsx not found. Run: pnpm --dir atlas install")
        return [str(TSX), str(script), *script_args]
    if suffix in (".yml", ".yaml"):
        if not AST_GREP.is_file():
            raise CodemodError("ast-grep not found. Run: pnpm --dir atlas install")
        return [str(AST_GREP), "scan", "--rule", str(script), "--update-all", *script_args]
    raise CodemodError(f"unsupported codemod file: {script}")


def diff_lines(con: duckdb.DuckDBPyConnection, limit: int = 40) -> list[str]:
    rows = con.execute(
        "SELECT change, lang, kind, name, old_file, old_line, new_file, new_line"
        " FROM v_symbol_diff ORDER BY 1, 2, 4"
    ).fetchall()
    lines: list[str] = []
    for change, lang, kind, name, old_f, old_l, new_f, new_l in rows[:limit]:
        src = f"{old_f}:{old_l}" if old_f else "-"
        dst = f"{new_f}:{new_l}" if new_f else "-"
        lines.append(f"{change} {lang} {kind} {name} {src} -> {dst}")
    if len(rows) > limit:
        lines.append(f"... {len(rows) - limit} more")
    return lines


def compare_counts(old: dict[str, int], new: dict[str, int]) -> tuple[bool, list[str]]:
    if ("dead_symbols" in old) != ("dead_symbols" in new):
        skipped = {k for k in (*old, *new) if report.is_deep_key(k)}
        old = {k: v for k, v in old.items() if k not in skipped}
        new = {k: v for k, v in new.items() if k not in skipped}
    lines: list[str] = []
    rose = False
    for key in sorted(k for k in (*old, *new) if "." in k):
        before, after = old.get(key, 0), new.get(key, 0)
        if before != after:
            lines.append(f"{key}: {before} -> {after}")
        rose = rose or after > before
    before_totals, after_totals = report.families(old), report.families(new)
    for family in sorted(set(before_totals) | set(after_totals)):
        before, after = before_totals.get(family, 0), after_totals.get(family, 0)
        if before != after:
            lines.append(f"{family}: {before} -> {after}")
        rose = rose or after > before
    return rose, lines


def baseline_snapshot(
    root: Path,
    data: Path,
    deep: bool,
    sync_fn: Callable[[Path, Path, bool], duckdb.DuckDBPyConnection],
) -> dict[str, int]:
    db_path = data / "world.duckdb"
    con = connect(db_path) if db_path.is_file() else sync_fn(root, data, deep)
    try:
        snapshot_symbols(con)
        return report.count_map(con)
    finally:
        con.close()


def run_codemod(
    root: Path,
    data: Path,
    script: Path,
    sync_fn: Callable[[Path, Path, bool], duckdb.DuckDBPyConnection],
    opts: CodemodOpts,
) -> CodemodResult:
    root, data, script = root.resolve(), data.resolve(), script.resolve()
    if not script.is_file():
        raise CodemodError(f"codemod script not found: {script}")
    cmd = dispatch_command(script, opts.args)
    old = baseline_snapshot(root, data, opts.deep, sync_fn)
    vcs.create_checkpoint(root, data, "_codemod")
    env = {"NODE_PATH": str(NODE_MODULES)} if script.suffix.lower() in (".ts", ".mts") else None
    res = shell.run_result(cmd, root, env=env)
    if res.returncode != 0:
        vcs.restore_checkpoint(root, data, "_codemod")
        return CodemodResult(
            ok=False,
            rolled_back=True,
            reason=f"script exited {res.returncode}",
            diff_lines=[],
            delta_lines=[],
            stdout=res.stdout,
            stderr=res.stderr,
        )
    con = sync_fn(root, data, opts.deep)
    try:
        diffs = diff_lines(con)
        new = report.count_map(con)
    finally:
        con.close()
    rose, deltas = compare_counts(old, new)
    if opts.dry_run:
        vcs.restore_checkpoint(root, data, "_codemod")
        return CodemodResult(True, True, "dry-run", diffs, deltas, res.stdout, res.stderr)
    if opts.auto_rollback and rose:
        vcs.restore_checkpoint(root, data, "_codemod")
        return CodemodResult(
            False, True, "regression detected", diffs, deltas, res.stdout, res.stderr
        )
    return CodemodResult(not rose, False, "applied", diffs, deltas, res.stdout, res.stderr)
