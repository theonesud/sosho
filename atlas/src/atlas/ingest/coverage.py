import json
import sqlite3
from pathlib import Path
from typing import Any, cast

import duckdb

from atlas.config import Config
from atlas.ingest.files import copy_rows, is_excluded

Row = tuple[str, str, str, int]


def rel_path(root: Path, raw: str) -> str | None:
    path = Path(raw)
    if path.is_absolute():
        try:
            path = path.relative_to(root.resolve())
        except ValueError:
            return None
    return path.as_posix().removeprefix("./")


def read_py_coverage(db_path: Path, root: Path, config: Config) -> list[Row]:
    if not db_path.is_file():
        return []
    db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        tables = {
            r[0]
            for r in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
        }
        if not {"line_bits", "file", "context"} <= tables:
            return []
        rows = db.execute(
            "SELECT c.context, f.path, lb.numbits"
            " FROM line_bits lb"
            " JOIN file f ON f.id = lb.file_id"
            " JOIN context c ON c.id = lb.context_id"
        ).fetchall()
    except sqlite3.Error:
        return []
    finally:
        db.close()
    counts: dict[tuple[str, str], int] = {}
    for ctx, raw_path, numbits in rows:
        rel = rel_path(root, str(raw_path))
        if not rel or is_excluded(rel, config):
            continue
        if isinstance(numbits, bytes):
            blob = numbits
        elif isinstance(numbits, bytearray):
            blob = bytes(numbits)
        elif isinstance(numbits, memoryview):
            blob = numbits.tobytes()
        else:
            blob = b""
        hits = sum(byte.bit_count() for byte in blob)
        if hits <= 0:
            continue
        key = (str(ctx or "<default>"), rel)
        counts[key] = counts.get(key, 0) + hits
    return [("py", test_id, file, hits) for (test_id, file), hits in sorted(counts.items())]


def read_ts_coverage(json_path: Path, root: Path, config: Config) -> list[Row]:
    if not json_path.is_file():
        return []
    try:
        data: object = json.loads(json_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    rows: list[Row] = []
    if isinstance(data, list):
        for item in cast("list[Any]", data):
            if not isinstance(item, dict):
                continue
            entry = cast("dict[str, Any]", item)
            rel = rel_path(root, str(entry.get("file", "")))
            hits = int(entry.get("hit_count", 0))
            if rel and not is_excluded(rel, config) and hits > 0:
                rows.append(("ts", str(entry.get("test_id", "<vitest>")), rel, hits))
        return rows
    if isinstance(data, dict):
        for raw_path, raw_entry in cast("dict[str, Any]", data).items():
            if not isinstance(raw_entry, dict):
                continue
            rel = rel_path(root, str(raw_path))
            if not rel or is_excluded(rel, config):
                continue
            stmts = cast("dict[str, Any]", raw_entry).get("s")
            if isinstance(stmts, dict):
                hits = sum(
                    1
                    for v in cast("dict[str, Any]", stmts).values()
                    if isinstance(v, int) and v > 0
                )
                if hits > 0:
                    rows.append(("ts", "<vitest>", rel, hits))
    return rows


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    py_paths = list(
        dict.fromkeys([root / ".coverage", *(root / p / ".coverage" for p in config.py_projects)])
    )
    ts_paths = list(
        dict.fromkeys(
            [
                root / "coverage" / "coverage-final.json",
                *(root / p / "coverage" / "coverage-final.json" for p in config.ts_projects),
            ]
        )
    )
    rows: list[Row] = []
    for path in py_paths:
        rows.extend(read_py_coverage(path, root, config))
    for path in ts_paths:
        rows.extend(read_ts_coverage(path, root, config))
    copy_rows(con, "test_coverage", rows)
    return len(rows)
