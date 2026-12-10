import os
from collections.abc import Iterator, Sequence
from pathlib import Path

import duckdb

from atlas.config import Config


def walk_files(root: Path, config: Config) -> Iterator[str]:
    excluded = set(config.exclude_dirs)
    for current, dirs, names in os.walk(root):
        base = Path(current).relative_to(root)
        dirs[:] = sorted(
            d for d in dirs if d not in excluded and not in_paths((base / d).as_posix(), config)
        )
        for name in sorted(names):
            rel = (base / name).as_posix()
            if not in_paths(rel, config):
                yield rel


def in_paths(rel: str, config: Config) -> bool:
    return any(rel == p or rel.startswith(f"{p}/") for p in config.exclude_paths)


def is_excluded(rel: str, config: Config) -> bool:
    parts = rel.split("/")[:-1]
    return any(part in config.exclude_dirs for part in parts) or in_paths(rel, config)


def insert_many(con: duckdb.DuckDBPyConnection, sql: str, rows: Sequence[Sequence[object]]) -> None:
    if rows:
        con.executemany(sql, rows)
