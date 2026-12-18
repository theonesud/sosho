import hashlib
import json
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

import duckdb
from pydantic import BaseModel, ConfigDict

from atlas.config import Config
from atlas.ingest import exclusions, scip_proto, scip_spans
from atlas.ingest.files import copy_rows, is_excluded, tracked_files, walk_files
from atlas.ingest.scip_symbol import IDENT, describe
from atlas.ingest.shell import run_result

PYREFLY = Path(sys.executable).parent / "pyrefly"
SCIP_TS = Path(__file__).resolve().parents[3] / "node_modules" / ".bin" / "scip-typescript"
CALLABLE_KINDS = ("function", "method", "class")
DEF, IMPORT, WRITE = 1, 2, 4
Symbol = tuple[str, str, str, str, str, int, int]
Ref = tuple[str, str, str, int, str, str | None]
Mark = tuple[str, str, str]
Point = tuple[int, int]
Extent = tuple[Point, Point, str]
FAR = 1 << 30


@dataclass
class Rows:
    symbols: list[Symbol] = field(default_factory=list[Symbol])
    refs: list[Ref] = field(default_factory=list[Ref])
    marks: list[Mark] = field(default_factory=list[Mark])
    unspanned: int = 0


@dataclass(frozen=True)
class Scope:
    lang: str
    prefix: str
    config: Config
    marks: dict[str, dict[int, str]]
    root: Path | None = None
    source_root: Path | None = None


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


def definition_spans(
    doc: scip_proto.Document, scope: Scope, rows: Rows
) -> tuple[list[Extent], dict[tuple[str, int], scip_spans.Span]]:
    found = scip_spans.definition_spans(scope.root / doc.path) if scope.root else {}
    extents: list[Extent] = []
    named: dict[tuple[str, int], scip_spans.Span] = {}
    for o in doc.occurrences:
        if not o.roles & DEF or o.symbol.startswith("local "):
            continue
        mine = found.get((o.line, o.col))
        if mine:
            named[(o.symbol, o.line)] = mine
            extents.append((mine.start, mine.end, o.symbol))
            continue
        if scope.root and not o.symbol.endswith("/"):
            rows.unspanned += 1
        if o.enclosing:
            extents.append(((o.enclosing[0], 0), (o.enclosing[1], FAR), o.symbol))
    return extents, named


def innermost(extents: list[Extent], occ: scip_proto.Occurrence) -> str | None:
    at = (occ.line, occ.col)
    inner = [e for e in extents if e[0] <= at < e[1] and e[2] != occ.symbol]
    if not inner:
        return None
    return min(inner, key=lambda e: (-e[0][0], -e[0][1], e[1]))[2]


def _local_name(
    info: scip_proto.Info | None,
    lines_cache: list[str] | None,
    source_path: Path | None,
    line: int,
    col: int,
) -> tuple[str | None, list[str] | None]:
    if info and info.name:
        return info.name, lines_cache
    if lines_cache is None and source_path and source_path.is_file():
        lines_cache = source_path.read_text(encoding="utf-8", errors="replace").splitlines()
    if lines_cache is None or line < 0 or line >= len(lines_cache):
        return None, lines_cache
    found = IDENT.match(lines_cache[line], col)
    return (found.group(0) if found else None), lines_cache


@dataclass
class DocContext:
    file: str
    infos: dict[str, scip_proto.Info]
    extents: list[Extent]
    seen: set[tuple[str, int]]
    source_path: Path | None
    lines_cache: list[str] | None = None


def _add_local_symbol(
    occ: scip_proto.Occurrence,
    scope: Scope,
    ctx: DocContext,
    rows: Rows,
) -> None:
    if role_of(occ.roles) != "def" or not ctx.extents or innermost(ctx.extents, occ) is None:
        return
    info = ctx.infos.get(occ.symbol)
    if info and info.kind not in (0, 61):
        return
    name, ctx.lines_cache = _local_name(info, ctx.lines_cache, ctx.source_path, occ.line, occ.col)
    if not name:
        return
    line = occ.line + 1
    local_id = f"local:{ctx.file}:{occ.symbol.split(' ', 1)[1]}"
    if (local_id, line) in ctx.seen:
        return
    ctx.seen.add((local_id, line))
    end = occ.enclosing[1] + 1 if occ.enclosing else line
    rows.symbols.append((scope.lang, local_id, "local_variable", name, ctx.file, line, end))


def document_rows(doc: scip_proto.Document, scope: Scope, rows: Rows) -> None:
    file = scope.prefix + doc.path
    if is_excluded(file, scope.config):
        return
    infos = {i.symbol: i for i in doc.symbols}
    decorated = scope.marks.get(file, {})
    extents, named = definition_spans(doc, scope, rows)
    seen: set[tuple[str, int]] = set()
    ctx = DocContext(
        file=file,
        infos=infos,
        extents=extents,
        seen=seen,
        source_path=(scope.source_root / file) if scope.source_root else None,
    )
    for occ in doc.occurrences:
        if not occ.symbol:
            continue
        if occ.symbol.startswith("local "):
            _add_local_symbol(occ, scope, ctx, rows)
            continue
        role = role_of(occ.roles)
        line = occ.line + 1
        rows.refs.append((scope.lang, occ.symbol, file, line, role, innermost(extents, occ)))
        if role != "def" or (occ.symbol, line) in seen:
            continue
        seen.add((occ.symbol, line))
        info = infos.get(occ.symbol)
        kind, name = describe(occ.symbol, info.kind if info else 0)
        mine = named.get((occ.symbol, occ.line))
        if kind == "property" and mine:
            name = mine.name
        scip_end = occ.enclosing[1] + 1 if occ.enclosing else line
        end = mine.end[0] + 1 if mine else scip_end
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


def _scip_slug(project: str) -> str:
    return "root" if project == "." else project.replace("/", "_")


def _prune_nested(dirs: list[str]) -> tuple[str, ...]:
    kept: list[str] = []
    for d in sorted(dirs, key=lambda item: (len(item.split("/")), item)):
        if "." in kept or any(d.startswith(f"{parent}/") for parent in kept):
            continue
        kept.append(d)
    return tuple(kept)


def detect_py_projects(
    root: Path, config: Config, tracked: list[str]
) -> tuple[tuple[str, ...], bool]:
    if config.py_projects:
        return config.py_projects, False
    py_files = [f for f in tracked if f.endswith(".py") and not is_excluded(f, config)]
    if not py_files:
        return (), True
    if (root / "pyproject.toml").is_file() or (root / "setup.py").is_file():
        return (".",), True
    candidates: list[str] = []
    for rel in tracked:
        if is_excluded(rel, config) or Path(rel).name != "pyproject.toml":
            continue
        parent = Path(rel).parent.as_posix()
        if any(f.startswith(f"{parent}/") for f in py_files):
            candidates.append(parent)
    return (_prune_nested(candidates) if candidates else (".",)), True


def detect_ts_projects(config: Config, tracked: list[str]) -> tuple[tuple[str, ...], bool]:
    if config.ts_projects:
        return config.ts_projects, False
    ts_files = [
        f
        for f in tracked
        if f.endswith((".ts", ".tsx")) and not f.endswith(".d.ts") and not is_excluded(f, config)
    ]
    if not ts_files:
        return (), True
    candidates: list[str] = []
    for rel in tracked:
        if is_excluded(rel, config) or Path(rel).name != "tsconfig.json":
            continue
        parent = Path(rel).parent.as_posix()
        if parent == "." or any(f.startswith(f"{parent}/") for f in ts_files):
            candidates.append(parent)
    return _prune_nested(candidates), True


def site_packages(root: Path, project: str) -> list[str]:
    base = root if project == "." else root / project
    found = sorted((base / ".venv" / "lib").glob("python*/site-packages"))
    return ["--site-packages-path", str(found[0])] if found else []


def index_python(root: Path, project: str, out: Path, tracked: list[str]) -> None:
    if not PYREFLY.is_file():
        raise RuntimeError("pyrefly not found. Run: uv sync --project atlas")
    project_dir = root if project == "." else root / project
    if not project_dir.is_dir():
        raise RuntimeError(f"{project} not found. Fix py_projects in atlas.toml.")
    out.unlink(missing_ok=True)
    files = [
        f for f in tracked if f.endswith(".py") and (project == "." or f.startswith(f"{project}/"))
    ]
    if not files:
        raise RuntimeError(f"{project} has no tracked .py files. Fix py_projects in atlas.toml.")
    project_name = root.name if project == "." else project
    args = [str(PYREFLY), "check", *files, "--search-path", ".", "--skip-interpreter-query"]
    args += site_packages(root, project)
    args += ["--report-scip", str(out), "--report-scip-project-name", project_name]
    args += ["--relative-to", "."]
    res = run_result(args, root)
    if res.returncode != 0 and (not out.is_file() or out.stat().st_size == 0):
        err = res.stderr.strip().splitlines()
        hint = f" ({err[-1]})" if err else ""
        raise RuntimeError(f"pyrefly failed{hint}")


def index_typescript(root: Path, project: str, out: Path) -> None:
    if not SCIP_TS.is_file():
        raise RuntimeError("scip-typescript not found. Run: pnpm --dir atlas install")
    project_dir = root if project == "." else root / project
    if not (project_dir / "tsconfig.json").is_file():
        raise RuntimeError(f"{project}/tsconfig.json not found. Fix ts_projects in atlas.toml.")
    out.unlink(missing_ok=True)
    args = [str(SCIP_TS), "index", "--no-progress-bar", "--output", str(out)]
    res = run_result([*args, "--cwd", str(project_dir)], root)
    if res.returncode != 0 and (not out.is_file() or out.stat().st_size == 0):
        err = res.stderr.strip().splitlines()
        hint = f" ({err[-1]})" if err else ""
        raise RuntimeError(f"scip-typescript failed{hint}")


def project_hash(root: Path, config: Config, project: str) -> str:
    digest = hashlib.sha256()
    for rel in walk_files(root, config, keep_paths=True):
        if project == "." or rel.startswith(f"{project}/"):
            digest.update(rel.encode() + b"\0")
            digest.update((root / rel).read_bytes() + b"\0")
    return digest.hexdigest()


class Meta(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scip: dict[str, str] = {}


def load_hashes(meta: Path) -> dict[str, str]:
    if not meta.is_file():
        return {}
    try:
        return Meta.model_validate_json(meta.read_text(encoding="utf-8")).scip
    except ValueError as error:
        raise RuntimeError(
            f"{meta} is corrupt: {error}. Delete it or run atlas sync --deep --force."
        ) from error


@dataclass
class Gate:
    meta: Path
    force: bool
    hashes: dict[str, str]

    @classmethod
    def open(cls, meta: Path, force: bool) -> "Gate":
        return cls(meta, force, load_hashes(meta))

    def save(self) -> None:
        text = json.dumps({"scip": self.hashes}, indent=2, sort_keys=True)
        self.meta.write_text(text + "\n", encoding="utf-8")

    def run(self, key: str, out: Path, digest: str, build: Callable[[], None]) -> str:
        name = key.split(":", 1)[1]
        if not self.force and out.is_file() and self.hashes.get(key) == digest:
            return f"scip {name}: reused"
        start = time.monotonic()
        if self.hashes.pop(key, None) is not None:
            self.save()
        build()
        self.hashes[key] = digest
        self.save()
        return f"scip {name}: indexed {time.monotonic() - start:.1f}s"


def ingest(
    con: duckdb.DuckDBPyConnection,
    root: Path,
    config: Config,
    work: Path,
    gate: Gate,
) -> tuple[int, int, float, list[str]]:
    start = time.monotonic()
    work.mkdir(parents=True, exist_ok=True)
    notes: list[str] = []
    routes = exclusions.route_lines(con)
    rows = Rows()
    py_docs: list[scip_proto.Document] = []
    tracked = tracked_files(root)
    known = set(tracked)
    tracked_py = [f for f in tracked if not is_excluded(f, config)]
    py_projects, py_auto = detect_py_projects(root, config, tracked)
    ts_projects, ts_auto = detect_ts_projects(config, tracked)
    for project in py_projects:
        out = work / f"py-{_scip_slug(project)}.scip"
        digest = project_hash(root, config, project)
        try:
            notes.append(
                gate.run(
                    f"py:{project}",
                    out,
                    digest,
                    lambda project=project, out=out: index_python(root, project, out, tracked_py),
                )
            )
            py_docs += [d for d in load(out, "py") if d.path in known]
        except RuntimeError as err:
            if not py_auto:
                raise
            notes.append(f"scip {project}: skipped ({err})")
    files = [d.path for d in py_docs if not is_excluded(d.path, config)]
    marks = exclusions.python_marks(root, files, routes)
    for doc in py_docs:
        document_rows(doc, Scope("py", "", config, marks, source_root=root), rows)
    for project in ts_projects:
        out = work / f"ts-{_scip_slug(project)}.scip"
        digest = project_hash(root, config, project)
        try:
            notes.append(
                gate.run(
                    f"ts:{project}",
                    out,
                    digest,
                    lambda project=project, out=out: index_typescript(root, project, out),
                )
            )
            docs = load(out, "ts")
        except RuntimeError as err:
            if not ts_auto:
                raise
            notes.append(f"scip {project}: skipped ({err})")
            continue
        prefix = "" if project == "." else f"{project}/"
        for doc in docs:
            if f"{prefix}{doc.path}" not in known:
                continue
            project_root = root if project == "." else root / project
            document_rows(
                doc, Scope("ts", prefix, config, {}, project_root, source_root=root), rows
            )
    copy_rows(con, "symbols", rows.symbols)
    copy_rows(con, "symbol_refs", rows.refs)
    copy_rows(con, "symbol_exclusions", rows.marks)
    return len(rows.symbols), len(rows.refs), time.monotonic() - start, notes
