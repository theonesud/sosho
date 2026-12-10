import builtins
import re
from dataclasses import dataclass
from pathlib import Path

import duckdb

from atlas.config import Config
from atlas.ingest.files import copy_rows, walk_files
from atlas.ingest.paths import normalize

Ref = tuple[str, int, str, str, bool]
SPAN = re.compile(r"`([^`\n]+)`")
LINK = re.compile(r"\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
ROUTE = re.compile(r"\b(GET|POST|PUT|PATCH|DELETE)\s+(/[\w\-./{}:<>]*)")
MAKE = re.compile(r"^make\s+(?:-\S+\s+)*([A-Za-z0-9_.-]+)(?:\s|$)")
ENV = re.compile(r"^([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)(?:=.*)?$")
LINE_SUFFIX = re.compile(r":(\d+)(?:[-:]\d+)?$")
MAKE_RULE = re.compile(r"^([A-Za-z0-9_%/.\- ]+?)\s*:(?!=)")
ROUTE_PARAM = re.compile(r"(?<=/)[:<][^/]*")
BAD_PATH = re.compile(r"[\s*{}<>$|\\=,;()\[\]!?\"']|\.\.\.")
CALL = re.compile(r"^([A-Za-z_]\w*)\((?:\.\.\.|[A-Za-z_][\w.]*(?:, ?[A-Za-z_][\w.]*)*)?\)$")
CODE_PATH = re.compile(r"[\w./-]+\.(?:py|tsx?)\b")
DOTTED = re.compile(r"^([A-Z][A-Za-z0-9]*)\.([A-Za-z_]\w*)(?:\(.*\))?$")
CAMEL = re.compile(r"^[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+$")
SNAKE = re.compile(r"^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$")
EXTENSIONS = frozenset(
    (
        "py",
        "ts",
        "tsx",
        "js",
        "mjs",
        "json",
        "yaml",
        "yml",
        "toml",
        "md",
        "sh",
        "sql",
        "css",
        "html",
        "ini",
        "txt",
        "cfg",
        "conf",
        "lock",
    )
)
NOT_FILES = frozenset(
    ("node.js", "next.js", "three.js", "vue.js", "react.js", "d3.js", "p5.js", "kebab-case.ts")
)
NOT_CALLS = frozenset(dir(builtins)) | {"fetch", "require", "setTimeout", "setInterval", "calc"}
CASE_NAMES = frozenset(
    ("PascalCase", "camelCase", "snake_case", "UPPER_SNAKE_CASE", "SCREAMING_SNAKE_CASE")
)
WORD = re.compile(r"[A-Za-z_]\w+")
CODE_SUFFIXES = (".py", ".ts", ".tsx", ".js", ".mjs", ".sql")
KNOWN_NAMES = (
    "SELECT name FROM symbols UNION SELECT regexp_extract(symbol, "
    "'([A-Za-z0-9_]+)(#|\\(\\)\\.|\\.)$', 1) FROM (SELECT DISTINCT symbol FROM symbol_refs)"
)


@dataclass(frozen=True)
class Context:
    root: Path
    prefix: str
    targets: frozenset[str]
    envs: frozenset[str]
    routes: frozenset[tuple[str, str]]
    suffixes: frozenset[str]
    known: frozenset[str]


def make_targets(root: Path) -> frozenset[str]:
    path = root / "Makefile"
    if not path.is_file():
        return frozenset()
    found: set[str] = set()
    for line in path.read_text(encoding="utf-8").splitlines():
        match = None if line.startswith(("\t", " ", "#")) else MAKE_RULE.match(line)
        if match:
            found.update(n for n in match.group(1).split() if not n.startswith("."))
    return frozenset(found)


def line_count(path: Path) -> int:
    return len(path.read_bytes().splitlines())


def path_ref(span: str, folder: Path, ctx: Context) -> tuple[str, bool] | None:
    name = span.split("#", 1)[0]
    found_line = LINE_SUFFIX.search(name)
    line = int(found_line.group(1)) if found_line else None
    if found_line:
        name = name[: found_line.start()]
    name = name.removeprefix("./")
    if not name or BAD_PATH.search(name) or "://" in name or name.startswith(("/", "~", "@", "-")):
        return None
    last = name.rstrip("/").rsplit("/", 1)[-1]
    stem, _, ext = last.rpartition(".")
    known_ext = bool(stem) and ext in EXTENSIONS
    slash = "/" in name
    if not (slash or known_ext) or name in NOT_FILES:
        return None
    first = name.split("/", 1)[0]
    seen = first in ctx.suffixes or any((b / first).exists() for b in (ctx.root, folder))
    if slash and not known_ext and not seen:
        return None
    target = name.rstrip("/")
    hit = next((p for p in (ctx.root / target, folder / target) if p.exists()), None)
    if hit is None:
        return (span.split("#", 1)[0], target in ctx.suffixes)
    ok = line is None or (hit.is_file() and line_count(hit) >= line)
    return (span.split("#", 1)[0], ok)


def symbol_ref(span: str, ctx: Context, with_path: bool) -> tuple[str, bool] | None:
    call = CALL.match(span)
    if call:
        name = call.group(1)
        return None if len(name) < 3 or name in NOT_CALLS else (span, name in ctx.known)
    dotted = DOTTED.match(span)
    if dotted:
        owner, attr = dotted.groups()
        return (span, attr in ctx.known) if owner in ctx.known else None
    if with_path and (CAMEL.match(span) or SNAKE.match(span)):
        return (span, span in ctx.known)
    return None


def span_ref(
    span: str, folder: Path, ctx: Context, with_path: bool
) -> tuple[str, str, bool] | None:
    span = span.strip()
    make = MAKE.match(span)
    if make:
        return ("make", make.group(1), make.group(1) in ctx.targets)
    env = ENV.match(span)
    if span in CASE_NAMES:
        return None
    if env:
        return ("env", env.group(1), env.group(1) in ctx.envs)
    found = path_ref(span, folder, ctx)
    if found:
        return ("path", *found)
    if not ctx.known:
        return None
    symbol = symbol_ref(span, ctx, with_path)
    return ("symbol", *symbol) if symbol else None


def route_refs(line: str, ctx: Context) -> list[tuple[str, str, bool]]:
    found: list[tuple[str, str, bool]] = []
    for method, raw in ROUTE.findall(line):
        path = raw.rstrip(".:")
        norm = normalize(ROUTE_PARAM.sub("{param}", path), ctx.prefix)
        found.append(("route", f"{method} {path}", (method, norm) in ctx.routes))
    return found


def scan_doc(rel: str, text: str, ctx: Context) -> list[Ref]:
    folder = (ctx.root / rel).parent
    found: dict[tuple[int, str, str], bool] = {}
    fenced = False
    for number, line in enumerate(text.splitlines(), start=1):
        if line.lstrip().startswith(("```", "~~~")):
            fenced = not fenced
            continue
        if fenced:
            continue
        refs = route_refs(line, ctx)
        with_path = CODE_PATH.search(line) is not None
        for span in SPAN.findall(line):
            ref = span_ref(span, folder, ctx, with_path)
            if ref:
                refs.append(ref)
        for link in LINK.findall(line):
            ref = path_ref(link, folder, ctx)
            if ref:
                refs.append(("path", *ref))
        for kind, target, ok in refs:
            found[(number, kind, target)] = ok
    return [(rel, n, kind, target, ok) for (n, kind, target), ok in found.items()]


def path_suffixes(files: list[str]) -> frozenset[str]:
    found: set[str] = set()
    for rel in files:
        parts = rel.split("/")
        for end in range(1, len(parts) + 1):
            found.update("/".join(parts[start:end]) for start in range(end))
    return frozenset(found)


def code_words(root: Path, files: list[str]) -> frozenset[str]:
    found: set[str] = set()
    for rel in files:
        if rel.endswith(CODE_SUFFIXES):
            found.update(WORD.findall((root / rel).read_text(encoding="utf-8", errors="replace")))
    return frozenset(found)


def column(con: duckdb.DuckDBPyConnection, sql: str) -> frozenset[str]:
    return frozenset(str(row[0]) for row in con.execute(sql).fetchall() if row[0])


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    files = list(walk_files(root, config))
    everything = list(walk_files(root, config, keep_paths=True))
    routes = frozenset(
        (str(m), str(p))
        for m, p in con.execute(
            "SELECT method, path_norm FROM api_edges WHERE side = 'backend'"
        ).fetchall()
    )
    known = column(con, KNOWN_NAMES)
    if known:
        known |= code_words(root, everything)
    ctx = Context(
        root=root,
        prefix=config.api_prefix,
        targets=make_targets(root),
        envs=column(con, "SELECT DISTINCT name FROM env_vars"),
        routes=routes,
        suffixes=path_suffixes(everything),
        known=known,
    )
    rows: list[Ref] = []
    for rel in files:
        if rel.endswith(".md"):
            rows.extend(scan_doc(rel, (root / rel).read_text(encoding="utf-8"), ctx))
    copy_rows(con, "doc_refs", rows)
    return len(rows)
