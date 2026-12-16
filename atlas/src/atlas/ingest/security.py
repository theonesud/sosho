import json
import re
import tomllib
from pathlib import Path
from typing import Any, cast

import duckdb

from atlas.config import Config
from atlas.ingest.files import copy_rows, walk_files

Row = tuple[str, str, str, int, str]

CODE_SUFFIXES = (".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".env", ".yml", ".yaml", ".toml")
SECRET_PATTERNS = (
    ("AWS access key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("GitHub token", re.compile(r"\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b")),
    ("Live API key", re.compile(r"\b(?:sk_live_|sk-live-|sk-ant-)[A-Za-z0-9_-]{12,}\b")),
    ("Private key header", re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----")),
)
ASSIGN_SECRET = re.compile(
    r"""\b(api_key|secret_key|password|private_key)\s*=\s*["']([^"'\n]{8,})["']""",
    re.IGNORECASE,
)
PLACEHOLDERS = ("example", "changeme", "dummy", "placeholder", "test", "your_")
PY_UNSAFE = (
    ("eval() call", re.compile(r"\beval\s*\(")),
    ("exec() call", re.compile(r"\bexec\s*\(")),
    ("pickle.loads() call", re.compile(r"\bpickle\.loads\s*\(")),
    ("shell=True subprocess call", re.compile(r"\bsubprocess\.[A-Za-z_]+\([^)]*shell\s*=\s*True")),
    ("yaml.load() without SafeLoader", re.compile(r"\byaml\.load\s*\((?![^)]*SafeLoader)")),
)
JS_UNSAFE = (
    ("dangerouslySetInnerHTML usage", re.compile(r"\bdangerouslySetInnerHTML\b")),
    ("innerHTML assignment", re.compile(r"\.innerHTML\s*=")),
    ("eval() call", re.compile(r"\beval\s*\(")),
    ("new Function() call", re.compile(r"\bnew\s+Function\s*\(")),
)


def _is_test(rel: str) -> bool:
    name = rel.rsplit("/", 1)[-1]
    return (
        "/tests/" in f"/{rel}/" or name.startswith("test_") or ".test." in name or ".spec." in name
    )


def _scan_code_line(rel: str, number: int, line: str, is_test: bool) -> list[Row]:
    rows: list[Row] = []
    if not is_test:
        for label, pattern in SECRET_PATTERNS:
            if pattern.search(line):
                rows.append(("hardcoded_secret", "danger", rel, number, label))
        assign = ASSIGN_SECRET.search(line)
        if assign:
            val = assign.group(2).lower()
            if not any(p in val for p in PLACEHOLDERS):
                rows.append(
                    ("hardcoded_secret", "danger", rel, number, f"Literal {assign.group(1)}")
                )
    patterns = (
        PY_UNSAFE
        if rel.endswith(".py")
        else JS_UNSAFE
        if rel.endswith((".ts", ".tsx", ".js", ".jsx", ".mjs"))
        else ()
    )
    for label, pattern in patterns:
        if not is_test and pattern.search(line):
            rows.append(("unsafe_code", "danger", rel, number, label))
    return rows


def _scan_manifests(rel: str, text: str) -> list[Row]:
    rows: list[Row] = []
    base = rel.rsplit("/", 1)[-1]
    if base == "package.json":
        try:
            raw_data: object = json.loads(text)
        except json.JSONDecodeError:
            return rows
        if not isinstance(raw_data, dict):
            return rows
        data = cast("dict[str, object]", raw_data)
        lines = text.splitlines()
        for section in ("dependencies", "devDependencies"):
            raw_deps = data.get(section)
            if not isinstance(raw_deps, dict):
                continue
            deps = cast("dict[str, object]", raw_deps)
            for pkg, ver in deps.items():
                if ver in ("*", "latest"):
                    line_no = next(
                        (i for i, ln in enumerate(lines, 1) if f'"{pkg}"' in ln),
                        1,
                    )
                    rows.append(("unpinned_dependency", "warning", rel, line_no, f"{pkg}: {ver}"))
    elif base == "pyproject.toml":
        try:
            parsed: dict[str, Any] = tomllib.loads(text)
        except tomllib.TOMLDecodeError:
            return rows
        project = parsed.get("project")
        raw_deps: object = (
            cast("dict[str, object]", project).get("dependencies", [])
            if isinstance(project, dict)
            else []
        )
        if isinstance(raw_deps, list):
            lines = text.splitlines()
            for dep in cast("list[object]", raw_deps):
                if isinstance(dep, str) and "*" in dep:
                    line_no = next((i for i, ln in enumerate(lines, 1) if dep in ln), 1)
                    rows.append(("unpinned_dependency", "warning", rel, line_no, dep))
    return rows


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    rows: list[Row] = []
    for rel in walk_files(root, config):
        base = rel.rsplit("/", 1)[-1]
        if base in ("package.json", "pyproject.toml"):
            text = (root / rel).read_text(encoding="utf-8", errors="replace")
            rows.extend(_scan_manifests(rel, text))
            continue
        if not rel.endswith(CODE_SUFFIXES):
            continue
        is_test = _is_test(rel)
        text = (root / rel).read_text(encoding="utf-8", errors="replace")
        for idx, line in enumerate(text.splitlines(), start=1):
            rows.extend(_scan_code_line(rel, idx, line, is_test))
    copy_rows(con, "security_issues", rows)
    return len(rows)
