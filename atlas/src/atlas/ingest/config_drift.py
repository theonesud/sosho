import glob
import posixpath
import re
import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

import duckdb

from atlas.config import Config
from atlas.ingest import compose
from atlas.ingest.entry import Entry, command_tokens, entries, resolve_module
from atlas.ingest.files import copy_rows, walk_files
from atlas.ingest.imports_py import detect_roots
from atlas.ingest.infra import COMPOSE_NAMES, find_line, logical_lines
from atlas.ingest.paths import normalize

Ref = tuple[str, int, str, str, bool]
Instruction = tuple[int, str, str]
URL = re.compile(r"https?://([\w.-]+)(?::\d+)?(/[^\s\"'\\)]*)?")
SERVICE_HOST = re.compile(r"https?://([A-Za-z0-9_-]+):")
LOCAL_PORT = re.compile(r"(?:localhost|127\.0\.0\.1):(\d{2,5})\b")
SCRIPT_TOKEN = re.compile(r"(?<![\w$/.-])[A-Za-z0-9_./-]+")
CD_DIR = re.compile(r"\bcd\s+([\w./-]+)")
PORT_SUFFIXES = (".py", ".ts", ".tsx", ".js", ".mjs", ".json", ".yaml", ".yml", ".toml", ".sh")
PORT_NAMES = ("Makefile", ".env.example")
LOCKS = ("lock.yaml", "lock.json", ".lock")
LOCAL_HOST = "localhost"
IMAGE_FLAGS = ("--from=",)


@dataclass(frozen=True)
class Facts:
    root: Path
    prefix: str
    bases: tuple[str, ...]
    services: tuple[compose.Service, ...]
    dockerfiles: dict[str, list[Instruction]]
    routes: frozenset[str]
    backend_tops: frozenset[str]
    attrs: frozenset[tuple[str, str]]
    ports: frozenset[int]


def dockerfile_entries(lines: list[Instruction]) -> list[tuple[int, Entry]]:
    found: list[tuple[int, Entry]] = []
    for number, word, rest in lines:
        if word in ("CMD", "ENTRYPOINT"):
            found.extend((number, e) for e in entries(command_tokens(rest)))
    return found


def resolve_entry(entry: Entry, facts: Facts, extra: tuple[str, ...]) -> tuple[str | None, bool]:
    if entry.kind == "script":
        for base in ("", *extra):
            candidate = posixpath.normpath(posixpath.join(base, entry.target))
            if (facts.root / candidate).is_file():
                return candidate, True
        return None, False
    module, _, attr = entry.target.partition(":")
    found = resolve_module(facts.root, facts.bases, module)
    if found is None:
        return None, False
    if attr and facts.attrs:
        return found, (found, attr) in facts.attrs
    return found, True


def service_dockerfile(svc: compose.Service, facts: Facts) -> list[Instruction]:
    return facts.dockerfiles.get(svc.dockerfile or "", [])


def service_entries(svc: compose.Service, facts: Facts) -> list[tuple[str, int, Entry]]:
    found = [(svc.file, svc.command_line, e) for e in entries(svc.command)]
    docker = svc.dockerfile or ""
    found += [(docker, n, e) for n, e in dockerfile_entries(service_dockerfile(svc, facts))]
    return found


def is_backend(found: list[tuple[str, int, Entry]], facts: Facts) -> bool:
    for _, _, entry in found:
        file, _ = resolve_entry(entry, facts, ())
        if file and file.split("/")[0] in facts.backend_tops:
            return True
    return False


def entry_row(
    source: str, line: int, entry: Entry, facts: Facts, extra: tuple[str, ...]
) -> Ref | None:
    if entry.kind == "script" and entry.target.startswith("/"):
        return None
    return (source, line, "entry_module", entry.target, resolve_entry(entry, facts, extra)[1])


def route_exists(path: str, facts: Facts) -> bool:
    return normalize(path.split("?", 1)[0], facts.prefix) in facts.routes


def health_rows(source: str, line: int, text: str, backend: bool, facts: Facts) -> list[Ref]:
    if not backend:
        return []
    return [
        (source, line, "healthcheck_route", path, route_exists(path, facts))
        for _, raw in URL.findall(text)
        for path in [raw or "/"]
    ]


def compose_rows(svc: compose.Service, names: frozenset[str], facts: Facts) -> list[Ref]:
    rows: list[Ref] = [(svc.file, n, "compose_service", d, d in names) for d, n in svc.depends]
    for _, value, line in svc.env:
        hosts = [h for h in SERVICE_HOST.findall(value) if h != LOCAL_HOST]
        rows.extend((svc.file, line, "compose_service", h, h in names) for h in hosts)
    mine = service_entries(svc, facts)
    for source, line, entry in mine:
        row = entry_row(source, line, entry, facts, (svc.context or "",))
        if row and source == svc.file:
            rows.append(row)
    if svc.health:
        host = next(iter(URL.findall(svc.health)), ("", ""))[0]
        target = next((s for s in facts.services if s.name == host), svc)
        backend = is_backend(service_entries(target, facts), facts)
        rows += health_rows(svc.file, svc.health_line, svc.health, backend, facts)
    return rows


def copy_sources(rest: str) -> list[str]:
    tokens = command_tokens(rest)
    if any(t.startswith(IMAGE_FLAGS) for t in tokens):
        return []
    plain = [t for t in tokens if not t.startswith("--")]
    return [] if len(plain) < 2 else [t for t in plain[:-1] if "$" not in t and "://" not in t]


def dockerfile_rows(rel: str, lines: list[Instruction], facts: Facts) -> list[Ref]:
    owners = [s for s in facts.services if s.dockerfile == rel]
    context = owners[0].context if owners and owners[0].context else posixpath.dirname(rel)
    rows: list[Ref] = []
    for number, word, rest in lines:
        if word in ("COPY", "ADD") and not rest.startswith("<<"):
            for source in copy_sources(rest):
                pattern = posixpath.normpath(posixpath.join(context, source.lstrip("/")))
                found = bool(glob.glob(str(facts.root / pattern)))
                rows.append((rel, number, "docker_copy", source, found))
    for number, entry in dockerfile_entries(lines):
        row = entry_row(rel, number, entry, facts, (context,))
        if row:
            rows.append(row)
    backend = is_backend([(rel, n, e) for n, e in dockerfile_entries(lines)], facts)
    for number, word, rest in lines:
        if word == "HEALTHCHECK":
            rows += health_rows(rel, number, rest, backend, facts)
    return rows


def port_rows(root: Path, files: list[str], facts: Facts) -> list[Ref]:
    rows: list[Ref] = []
    for rel in files:
        name = rel.rsplit("/", 1)[-1]
        wanted = (
            name.endswith(PORT_SUFFIXES)
            or name in PORT_NAMES
            or name.startswith("Dockerfile")
            or name.endswith(".Dockerfile")
        )
        if not wanted or name.endswith(LOCKS):
            continue
        text = (root / rel).read_text(encoding="utf-8", errors="replace")
        for number, line in enumerate(text.splitlines(), start=1):
            ports = sorted(set(LOCAL_PORT.findall(line)))
            rows.extend((rel, number, "compose_port", p, int(p) in facts.ports) for p in ports)
    return rows


def script_tokens(line: str) -> list[str]:
    found: list[str] = []
    for token in SCRIPT_TOKEN.findall(line):
        base = token.rsplit("/", 1)[-1]
        hidden = base.startswith(".") and base.count(".") == 1
        if not token.startswith(("-", "/")) and not hidden and token.endswith((".py", ".sh")):
            found.append(token.removeprefix("./"))
        elif token.startswith("bin/"):
            found.append(token)
    return found


def makefile_rows(rel: str, text: str, root: Path) -> list[Ref]:
    folder = posixpath.dirname(rel)
    rows: list[Ref] = []
    for number, line in enumerate(text.splitlines(), start=1):
        if line.lstrip().startswith("#"):
            continue
        bases = [folder, *(posixpath.join(folder, d) for d in CD_DIR.findall(line))]
        for token in script_tokens(line):
            found = any(
                (root / posixpath.normpath(posixpath.join(b, token))).exists() for b in bases
            )
            rows.append((rel, number, "script_path", token, found))
    return rows


def toml_strings(value: object) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [s for v in cast("dict[str, Any]", value).values() for s in toml_strings(v)]
    if isinstance(value, list):
        return [s for v in cast("list[Any]", value) for s in toml_strings(v)]
    return []


def pyproject_rows(rel: str, text: str, root: Path, facts: Facts) -> list[Ref]:
    data = tomllib.loads(text)
    folder = posixpath.dirname(rel)
    lines = text.splitlines()
    rows: list[Ref] = []
    scripts = cast("dict[str, Any]", data.get("project", {}).get("scripts", {}))
    bases = (folder, posixpath.join(folder, "src"))
    for value in map(str, scripts.values()):
        module = value.partition(":")[0]
        found = any(resolve_module(root, (b,), module) for b in bases)
        rows.append((rel, find_line(lines, re.escape(value)), "script_path", value, found))
    tools = cast("dict[str, Any]", data.get("tool", {}))
    for value in toml_strings(tools):
        if " " in value or any(c in value for c in "*{}$") or "://" in value:
            continue
        if value.endswith((".py", ".sh")) or value.startswith("bin/"):
            exists = any((root / posixpath.join(b, value)).exists() for b in ("", folder))
            rows.append((rel, find_line(lines, re.escape(value)), "script_path", value, exists))
    return rows


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    files = list(walk_files(root, config))
    services: list[compose.Service] = []
    dockerfiles: dict[str, list[Instruction]] = {}
    for rel in files:
        base = rel.rsplit("/", 1)[-1]
        text = (root / rel).read_text(encoding="utf-8") if is_config(base) else ""
        if base in COMPOSE_NAMES:
            services.extend(compose.parse(rel, text))
        elif base.startswith("Dockerfile") or base.endswith(".Dockerfile"):
            dockerfiles[rel] = [
                (n, ln.partition(" ")[0].upper(), ln.partition(" ")[2].strip())
                for n, ln in logical_lines(text)
            ]
    tops = con.execute("SELECT DISTINCT file FROM api_edges WHERE side = 'backend'").fetchall()
    routes = con.execute(
        "SELECT DISTINCT path_norm FROM api_edges WHERE side = 'backend'"
    ).fetchall()
    attrs = con.execute("SELECT file, name FROM symbols WHERE lang = 'py'").fetchall()
    facts = Facts(
        root=root,
        prefix=config.api_prefix,
        bases=("", *config.py_projects, *detect_roots(set(files))),
        services=tuple(services),
        dockerfiles=dockerfiles,
        routes=frozenset(str(r[0]) for r in routes),
        backend_tops=frozenset(str(t[0]).split("/")[0] for t in tops),
        attrs=frozenset((str(f), str(n)) for f, n in attrs),
        ports=frozenset({p for s in services for p in s.ports} | expose_ports(dockerfiles)),
    )
    names = frozenset(s.name for s in services)
    rows: list[Ref] = []
    for svc in services:
        rows += compose_rows(svc, names, facts)
    for rel, lines in dockerfiles.items():
        rows += dockerfile_rows(rel, lines, facts)
    for rel in files:
        base = rel.rsplit("/", 1)[-1]
        if base == "Makefile":
            rows += makefile_rows(rel, (root / rel).read_text(encoding="utf-8"), root)
        elif base == "pyproject.toml":
            rows += pyproject_rows(rel, (root / rel).read_text(encoding="utf-8"), root, facts)
    rows += port_rows(root, files, facts)
    copy_rows(con, "config_refs", rows)
    return len(rows)


def is_config(base: str) -> bool:
    return base in COMPOSE_NAMES or base.startswith("Dockerfile") or base.endswith(".Dockerfile")


def expose_ports(dockerfiles: dict[str, list[Instruction]]) -> set[int]:
    return {
        n
        for lines in dockerfiles.values()
        for _, word, rest in lines
        if word == "EXPOSE"
        for token in rest.split()
        for n in compose.port_numbers(token)
    }
