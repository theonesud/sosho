import asyncio
import json
import re
import shutil
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, cast

import duckdb

from atlas.config import Config
from atlas.ingest.files import insert_many, is_excluded

Row = tuple[str, str, str, str, str, int, str]


@dataclass
class LintResult:
    rows: int = 0
    skipped: list[str] = field(default_factory=list[str])
    failed: list[str] = field(default_factory=list[str])


def as_list(value: object) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    return [
        cast("dict[str, Any]", item) for item in cast("list[Any]", value) if isinstance(item, dict)
    ]


def relative(root: Path, name: str) -> str:
    path = Path(name)
    if path.is_absolute():
        try:
            path = path.relative_to(root.resolve())
        except ValueError:
            return path.as_posix()
    return path.as_posix().removeprefix("./")


def row(tool: str, code: str, category: str, message: str, where: tuple[str, int]) -> Row:
    file, line = where
    return (tool, code, category, message, file, line, file.split("/", 1)[0])


async def execute(args: list[str], root: Path) -> str:
    proc = await asyncio.create_subprocess_exec(
        *args,
        cwd=root,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )
    out, _ = await proc.communicate()
    return out.decode()


def run(args: list[str], root: Path) -> str:
    return asyncio.run(execute(args, root))


def ruff_rows(exe: str, root: Path) -> list[Row]:
    done = run([exe, "check", "--output-format", "json", "--exit-zero", "--no-cache", "."], root)
    rows: list[Row] = []
    for item in as_list(json.loads(done or "[]")):
        code = str(item.get("code") or "syntax")
        match = re.match(r"[A-Z]+", code)
        file = relative(root, str(item.get("filename", "")))
        location = cast("dict[str, Any]", item.get("location") or {})
        rows.append(
            row(
                "ruff",
                code,
                match.group(0) if match else "E",
                str(item["message"]),
                (file, int(location.get("row", 0))),
            )
        )
    return rows


def deptry_rows(exe: str, root: Path) -> list[Row]:
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "deptry.json"
        run([exe, ".", "--json-output", str(out)], root)
        data: object = json.loads(out.read_text(encoding="utf-8")) if out.is_file() else []
    rows: list[Row] = []
    for item in as_list(data):
        error = cast("dict[str, Any]", item.get("error") or {})
        location = cast("dict[str, Any]", item.get("location") or {})
        code = str(error.get("code", "DEP"))
        file = relative(root, str(location.get("file", "")))
        rows.append(
            row(
                "deptry",
                code,
                code.rstrip("0123456789"),
                str(error.get("message", "")),
                (file, int(location.get("line") or 0)),
            )
        )
    return rows


def knip_rows(exe: str, root: Path) -> list[Row]:
    done = run([exe, "--reporter", "json"], root)
    data = cast("dict[str, Any]", json.loads(done or "{}"))
    rows = [
        row("knip", "files", "files", "unused file", (str(f), 0)) for f in data.get("files", [])
    ]
    for issue in as_list(data.get("issues")):
        file = relative(root, str(issue.get("file", "")))
        for category, entries in issue.items():
            rows.extend(
                row(
                    "knip",
                    category,
                    category,
                    str(entry.get("name", "")),
                    (file, int(entry.get("line") or 0)),
                )
                for entry in as_list(entries)
            )
    return rows


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> LintResult:
    result = LintResult()
    tools = (("ruff", ruff_rows), ("deptry", deptry_rows), ("knip", knip_rows))
    for name, collect in tools:
        exe = shutil.which(name)
        if exe is None:
            result.skipped.append(name)
            continue
        try:
            rows = [r for r in collect(exe, root) if not is_excluded(r[4], config)]
        except (json.JSONDecodeError, OSError, KeyError, ValueError) as error:
            result.failed.append(f"{name}: {error}")
            continue
        insert_many(con, "INSERT INTO diagnostics VALUES (?, ?, ?, ?, ?, ?, ?)", rows)
        result.rows += len(rows)
    return result
