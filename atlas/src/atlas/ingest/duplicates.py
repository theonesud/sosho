import json
from pathlib import Path
from typing import Any, cast

import duckdb

from atlas.config import Config
from atlas.ingest.exclusions import is_test_file
from atlas.ingest.files import copy_rows, tracked_files
from atlas.ingest.linters import as_list
from atlas.ingest.shell import run_result

JSCPD = Path(__file__).resolve().parents[3] / "node_modules" / ".bin" / "jscpd"
FORMATS = "python,typescript,tsx"
REPORT = "jscpd-report.json"
Row = tuple[int, str, str, int, int, int, bool]


def ignore_globs(root: Path, config: Config, data: Path) -> list[str]:
    globs = [f"**/{d}/**" for d in config.exclude_dirs]
    for path in config.exclude_paths:
        globs += [path, f"{path}/**"]
    globs.append("**/*.d.ts")
    if data.is_relative_to(root):
        globs.append(f"{data.relative_to(root).as_posix()}/**")
    return globs


def lang_of(fmt: str) -> str:
    return "py" if fmt == "python" else "ts"


def clone_rows(report: dict[str, Any], config: Config, known: set[str]) -> list[Row]:
    rows: list[Row] = []
    clones = [
        c
        for c in as_list(report.get("duplicates"))
        if {str(c["firstFile"]["name"]), str(c["secondFile"]["name"])} <= known
    ]
    for number, clone in enumerate(clones, start=1):
        lang = lang_of(str(clone["format"]))
        for side in ("firstFile", "secondFile"):
            part = cast("dict[str, Any]", clone[side])
            file = str(part["name"])
            rows.append(
                (
                    number,
                    lang,
                    file,
                    int(part["start"]),
                    int(part["end"]),
                    int(clone["tokens"]),
                    is_test_file(file, config),
                )
            )
    return rows


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config, data: Path) -> int:
    if not JSCPD.is_file():
        raise RuntimeError("jscpd not found. Run: pnpm --dir atlas install")
    out = data / "jscpd"
    out.mkdir(parents=True, exist_ok=True)
    (out / REPORT).unlink(missing_ok=True)
    args = [str(JSCPD), ".", "--min-tokens", str(config.dup_min_tokens), "--format", FORMATS]
    args += ["--ignore", ",".join(ignore_globs(root, config, data))]
    args += ["--reporters", "json", "--output", str(out), "--silent", "--no-tips"]
    res = run_result(args, root)
    if not (out / REPORT).is_file():
        err = res.stderr.strip().splitlines()
        hint = f" ({err[-1]})" if err else ""
        raise RuntimeError(f"jscpd wrote no report at {out / REPORT}{hint}.")
    rows = clone_rows(
        json.loads((out / REPORT).read_text(encoding="utf-8")), config, set(tracked_files(root))
    )
    copy_rows(con, "duplicates", rows)
    return len(rows) // 2
