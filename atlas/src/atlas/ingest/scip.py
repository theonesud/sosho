import sys
import time
from dataclasses import dataclass, field
from pathlib import Path

import duckdb

from atlas.config import Config
from atlas.ingest import exclusions, scip_proto
from atlas.ingest.files import copy_rows, is_excluded
from atlas.ingest.linters import run
from atlas.ingest.scip_symbol import describe

PYREFLY = Path(sys.executable).parent / "pyrefly"
SCIP_TS = Path(__file__).resolve().parents[3] / "node_modules" / ".bin" / "scip-typescript"
CALLABLE_KINDS = ("function", "method", "class")
DEF, IMPORT, WRITE = 1, 2, 4
Symbol = tuple[str, str, str, str, str, int, int]
Ref = tuple[str, str, str, int, str, str | None]
Mark = tuple[str, str, str]


@dataclass
class Rows:
    symbols: list[Symbol] = field(default_factory=list[Symbol])
    refs: list[Ref] = field(default_factory=list[Ref])
    marks: list[Mark] = field(default_factory=list[Mark])


@dataclass(frozen=True)
class Scope:
    lang: str
    prefix: str
    config: Config
    marks: dict[str, dict[int, str]]


def role_of(roles: int) -> str:
    if roles & DEF:
        return "def"
    if roles & IMPORT:
        return "import"
    return "write" if roles & WRITE else "ref"


def mark_symbol(name: str, file: str, scope: Scope) -> str | None:
    if name.startswith("__") and name.endswith("__"):
        return "dunder"
    return exclusions.file_reason(file, scope.config)


def document_rows(doc: scip_proto.Document, scope: Scope, rows: Rows) -> None:
    file = scope.prefix + doc.path
    if is_excluded(file, scope.config):
        return
    infos = {i.symbol: i for i in doc.symbols}
    decorated = scope.marks.get(file, {})
    spans = [
        (o.enclosing[0], o.enclosing[1], o.symbol)
        for o in doc.occurrences
        if o.roles & DEF and o.enclosing and not o.symbol.startswith("local ")
    ]
    seen: set[tuple[str, int]] = set()
    for occ in doc.occurrences:
        if not occ.symbol or occ.symbol.startswith("local "):
            continue
        role = role_of(occ.roles)
        line = occ.line + 1
        inner = [s for s in spans if s[0] <= occ.line <= s[1] and s[2] != occ.symbol]
        caller = min(inner, key=lambda s: s[1] - s[0])[2] if inner else None
        rows.refs.append((scope.lang, occ.symbol, file, line, role, caller))
        if role != "def" or (occ.symbol, line) in seen:
            continue
        seen.add((occ.symbol, line))
        info = infos.get(occ.symbol)
        kind, name = describe(occ.symbol, info.kind if info else 0)
        end = occ.enclosing[1] + 1 if occ.enclosing else line
        rows.symbols.append((scope.lang, occ.symbol, kind, name, file, line, end))
        reason = mark_symbol(name, file, scope)
        if kind in CALLABLE_KINDS:
            reason = reason or decorated.get(line)
        if info and info.implements:
            reason = reason or "overrides_base"
        if reason:
            rows.marks.append((scope.lang, occ.symbol, reason))


def load(path: Path, lang: str) -> list[scip_proto.Document]:
    if not path.is_file() or path.stat().st_size == 0:
        raise RuntimeError(f"{lang} indexer wrote no SCIP index at {path}.")
    docs = scip_proto.read_index(path.read_bytes())
    if not docs:
        raise RuntimeError(f"{path} holds no documents. Fix the project list in atlas.toml.")
    return docs


def site_packages(root: Path, project: str) -> list[str]:
    found = sorted((root / project / ".venv" / "lib").glob("python*/site-packages"))
    return ["--site-packages-path", str(found[0])] if found else []


def index_python(root: Path, project: str, out: Path) -> None:
    if not PYREFLY.is_file():
        raise RuntimeError("pyrefly not found. Run: uv sync --project atlas")
    if not (root / project).is_dir():
        raise RuntimeError(f"{project} not found. Fix py_projects in atlas.toml.")
    out.unlink(missing_ok=True)
    args = [str(PYREFLY), "check", project, "--search-path", ".", "--skip-interpreter-query"]
    args += site_packages(root, project)
    args += ["--report-scip", str(out), "--report-scip-project-name", project]
    args += ["--relative-to", "."]
    run(args, root)


def index_typescript(root: Path, project: str, out: Path) -> None:
    if not SCIP_TS.is_file():
        raise RuntimeError("scip-typescript not found. Run: pnpm --dir atlas install")
    if not (root / project / "tsconfig.json").is_file():
        raise RuntimeError(f"{project}/tsconfig.json not found. Fix ts_projects in atlas.toml.")
    out.unlink(missing_ok=True)
    args = [str(SCIP_TS), "index", "--no-progress-bar", "--output", str(out)]
    run([*args, "--cwd", str(root / project)], root)


def ingest(
    con: duckdb.DuckDBPyConnection, root: Path, config: Config, work: Path
) -> tuple[int, int, float]:
    start = time.monotonic()
    work.mkdir(parents=True, exist_ok=True)
    routes = exclusions.route_lines(con)
    rows = Rows()
    py_docs: list[scip_proto.Document] = []
    for project in config.py_projects:
        out = work / f"py-{project.replace('/', '_')}.scip"
        index_python(root, project, out)
        py_docs += load(out, "py")
    files = [d.path for d in py_docs if not is_excluded(d.path, config)]
    marks = exclusions.python_marks(root, files, routes)
    for doc in py_docs:
        document_rows(doc, Scope("py", "", config, marks), rows)
    for project in config.ts_projects:
        out = work / f"ts-{project.replace('/', '_')}.scip"
        index_typescript(root, project, out)
        for doc in load(out, "ts"):
            document_rows(doc, Scope("ts", f"{project}/", config, {}), rows)
    copy_rows(con, "symbols", rows.symbols)
    copy_rows(con, "symbol_refs", rows.refs)
    copy_rows(con, "symbol_exclusions", rows.marks)
    return len(rows.symbols), len(rows.refs), time.monotonic() - start
