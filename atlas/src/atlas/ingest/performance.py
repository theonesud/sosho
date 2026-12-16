import ast
import re
from pathlib import Path

import duckdb

from atlas.config import Config
from atlas.ingest.files import copy_rows, walk_files

Row = tuple[str, str, str, int, str]

LARGE_BYTES = 512 * 1024
LOCK_SUFFIXES = (".lock", "lock.json", "lock.yaml", ".duckdb", ".duckdb.wal")
WILDCARD_IMPORT = re.compile(
    r"""import\s+(?:\*\s+as\s+\w+|_\s+)\s+from\s+["'](lodash|lucide-react|@mui/icons-material|rxjs)["']"""
)
SELECT_STAR = re.compile(r"\bSELECT\s+\*\s+FROM\b", re.IGNORECASE)
FSTRING_SQL = re.compile(r"""\.execute\(\s*f["']""")
BLOCKING_CALLS = (
    "time.sleep",
    "requests.get",
    "requests.post",
    "requests.put",
    "requests.delete",
    "requests.patch",
)


def _is_test(rel: str) -> bool:
    name = rel.rsplit("/", 1)[-1]
    return (
        "/tests/" in f"/{rel}/" or name.startswith("test_") or ".test." in name or ".spec." in name
    )


def _call_name(node: ast.Call) -> str:
    if isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name):
        return f"{node.func.value.id}.{node.func.attr}"
    return ""


def _scan_python(rel: str, text: str) -> list[Row]:
    rows: list[Row] = []
    for idx, line in enumerate(text.splitlines(), start=1):
        if SELECT_STAR.search(line) or FSTRING_SQL.search(line):
            rows.append(("unsafe_sql_query", "warning", rel, idx, line.strip()[:120]))
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return rows
    for node in ast.walk(tree):
        if isinstance(node, ast.AsyncFunctionDef):
            for child in ast.walk(node):
                if isinstance(child, ast.Call):
                    name = _call_name(child)
                    if name in BLOCKING_CALLS:
                        rows.append(
                            (
                                "blocking_async_io",
                                "warning",
                                rel,
                                child.lineno,
                                f"{name}() inside async {node.name}",
                            )
                        )
    return rows


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    rows: list[Row] = []
    for rel in walk_files(root, config):
        path = root / rel
        if not rel.endswith(LOCK_SUFFIXES) and path.stat().st_size > LARGE_BYTES:
            kb = path.stat().st_size // 1024
            rows.append(("large_asset", "warning", rel, 1, f"{kb} KB asset"))
        if _is_test(rel):
            continue
        if rel.endswith(".py"):
            rows.extend(_scan_python(rel, path.read_text(encoding="utf-8", errors="replace")))
        elif rel.endswith((".ts", ".tsx", ".js", ".jsx", ".mjs")):
            text = path.read_text(encoding="utf-8", errors="replace")
            for idx, line in enumerate(text.splitlines(), start=1):
                m = WILDCARD_IMPORT.search(line)
                if m:
                    rows.append(
                        (
                            "wildcard_bundle_import",
                            "warning",
                            rel,
                            idx,
                            f"Broad import from {m.group(1)}",
                        )
                    )
    copy_rows(con, "perf_issues", rows)
    return len(rows)
