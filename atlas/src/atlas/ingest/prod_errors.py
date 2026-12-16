import json
import re
from pathlib import Path
from typing import cast

import duckdb

from atlas.config import Config
from atlas.ingest.files import copy_rows

Row = tuple[str, str, int, int, str, str]

FILE_LINE = re.compile(r"([\w./-]+\.(?:py|tsx?|jsx?|mjs)):(\d+)")


def _known_files(con: duckdb.DuckDBPyConnection) -> set[str]:
    return {str(row[0]) for row in con.execute("SELECT path FROM modules").fetchall()}


def _parse_jsonl(path: Path, known: set[str]) -> list[tuple[str, str, int, int, str, str]]:
    parsed: list[tuple[str, str, int, int, str, str]] = []
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw.strip()
        if not line:
            continue
        try:
            raw_item: object = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(raw_item, dict):
            continue
        item = cast("dict[str, object]", raw_item)
        file_val = str(item.get("file", "")).lstrip("./")
        if not file_val or (known and file_val not in known):
            continue
        raw_line = item.get("line")
        line_no = raw_line if isinstance(raw_line, int) else int(str(raw_line or 1))
        raw_count = item.get("count")
        count = max(1, raw_count if isinstance(raw_count, int) else int(str(raw_count or 1)))
        message = str(item.get("message") or "Production error")[:200]
        source = str(item.get("source") or "log")
        last_seen = str(item.get("timestamp") or item.get("last_seen") or "")
        parsed.append((source, file_val, line_no, count, message, last_seen))
    return parsed


def _parse_plain_log(path: Path, known: set[str]) -> list[tuple[str, str, int, int, str, str]]:
    parsed: list[tuple[str, str, int, int, str, str]] = []
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        m = FILE_LINE.search(raw)
        if not m:
            continue
        file_val = m.group(1).lstrip("./")
        if known and file_val not in known:
            continue
        parsed.append(("log", file_val, int(m.group(2)), 1, raw.strip()[:200], ""))
    return parsed


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config, data: Path) -> int:
    del config
    known = _known_files(con)
    raw_rows: list[tuple[str, str, int, int, str, str]] = []
    for candidate in (data / "errors.jsonl", root / ".atlas" / "errors.jsonl"):
        if candidate.is_file():
            raw_rows.extend(_parse_jsonl(candidate, known))
            break
    log_file = root / "errors.log"
    if log_file.is_file():
        raw_rows.extend(_parse_plain_log(log_file, known))

    grouped: dict[tuple[str, str, int, str], tuple[int, str]] = {}
    for source, file_val, line_no, count, message, last_seen in raw_rows:
        key = (source, file_val, line_no, message)
        prev_count, prev_seen = grouped.get(key, (0, ""))
        grouped[key] = (prev_count + count, max(prev_seen, last_seen))

    rows: list[Row] = [
        (source, file_val, line_no, count, message, last_seen)
        for (source, file_val, line_no, message), (count, last_seen) in sorted(grouped.items())
    ]
    copy_rows(con, "prod_errors", rows)
    return len(rows)
