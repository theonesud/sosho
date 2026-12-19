import csv
import tempfile
from collections.abc import Iterator, Sequence
from pathlib import Path

import duckdb

from atlas.config import Config
from atlas.ingest.shell import run


def tracked_files(root: Path) -> list[str]:
    if (root / ".jj").is_dir():
        run(["jj", "status"], root)
        listed = run(["jj", "file", "list"], root)
        return sorted(rel for rel in listed.splitlines() if rel and (root / rel).is_file())
    inside = run(["git", "rev-parse", "--is-inside-work-tree"], root).strip()
    if inside != "true":
        raise RuntimeError(f"{root} is not a git work tree. Run git init or fix --root.")
    listed = run(["git", "ls-files", "-z", "-co", "--exclude-standard"], root)
    return sorted(rel for rel in set(listed.split("\0")) if rel and (root / rel).is_file())


def walk_files(root: Path, config: Config, keep_paths: bool = False) -> Iterator[str]:
    excluded = set(config.exclude_dirs)
    for rel in tracked_files(root):
        if any(part in excluded for part in rel.split("/")[:-1]):
            continue
        if keep_paths or not in_paths(rel, config):
            yield rel


def in_paths(rel: str, config: Config) -> bool:
    return any(rel == p or rel.startswith(f"{p}/") for p in config.exclude_paths)


def is_excluded(rel: str, config: Config) -> bool:
    parts = rel.split("/")[:-1]
    return any(part in config.exclude_dirs for part in parts) or in_paths(rel, config)


def insert_many(con: duckdb.DuckDBPyConnection, sql: str, rows: Sequence[Sequence[object]]) -> None:
    if rows:
        con.executemany(sql, rows)


def copy_rows(con: duckdb.DuckDBPyConnection, table: str, rows: Sequence[Sequence[object]]) -> None:
    if not rows:
        return
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / f"{table}.csv"
        with path.open("w", newline="", encoding="utf-8") as handle:
            csv.writer(handle).writerows([r"\N" if v is None else v for v in row] for row in rows)
        con.execute(
            f"COPY {table} FROM '{path}' (HEADER false, NULLSTR '\\N', QUOTE '\"', ESCAPE '\"')"
        )


def unit_of(rel: str, depth: int) -> str:
    parts = rel.split("/")
    dirs, name = parts[:-1], parts[-1]
    if "tests" in dirs:
        return "/".join(dirs[: dirs.index("tests") + 1])
    unit = "/".join(dirs[:depth]) or "."
    if name.startswith("test_") or ".test." in name or ".spec." in name:
        return f"{unit}:tests"
    return unit
