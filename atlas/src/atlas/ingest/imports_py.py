from pathlib import Path, PurePosixPath

import duckdb
from tree_sitter import Node

from atlas.config import Config
from atlas.ingest.files import insert_many, unit_of, walk_files
from atlas.ingest.parse import line_of, parse, text, walk

Edge = tuple[str, str, str, bool, int]
Module = tuple[str, str, str, int]


def detect_roots(files: set[str]) -> tuple[str, ...]:
    roots = {""}
    for rel in files:
        parts = rel.split("/")[:-1]
        if "src" in parts:
            roots.add("/".join(parts[: parts.index("src") + 1]))
    return tuple(sorted(roots))


def dotted(node: Node | None) -> list[str]:
    return [part for part in text(node).split(".") if part]


def resolve(files: set[str], base: str, parts: list[str]) -> str | None:
    stem = "/".join(part for part in (base, *parts) if part)
    for candidate in (f"{stem}.py", f"{stem}/__init__.py"):
        if candidate in files:
            return candidate
    return None


def resolve_absolute(files: set[str], roots: tuple[str, ...], parts: list[str]) -> str | None:
    for root in roots:
        found = resolve(files, root, parts)
        if found:
            return found
    return None


def file_edges(rel: str, source: bytes, files: set[str], roots: tuple[str, ...]) -> list[Edge]:
    edges: dict[tuple[str, bool, int], None] = {}
    for node in walk(parse("python", source)):
        if node.type not in ("import_statement", "import_from_statement"):
            continue
        line = line_of(node)
        for dst, external in statement_edges(node, rel, files, roots):
            if dst != rel:
                edges[(dst, external, line)] = None
    return [("py", rel, dst, external, line) for dst, external, line in edges]


def statement_edges(
    node: Node, rel: str, files: set[str], roots: tuple[str, ...]
) -> list[tuple[str, bool]]:
    found: list[tuple[str, bool]] = []
    if node.type == "import_statement":
        for item in node.children_by_field_name("name"):
            parts = dotted(item.child_by_field_name("name") or item)
            found.append(deepest(files, roots, parts))
        return found
    module = node.child_by_field_name("module_name")
    names = [
        dotted(n.child_by_field_name("name") or n) for n in node.children_by_field_name("name")
    ]
    if module is not None and module.type == "relative_import":
        prefix = next((c for c in module.children if c.type == "import_prefix"), None)
        parts = dotted(next((c for c in module.children if c.type == "dotted_name"), None))
        base = list(PurePosixPath(rel).parent.parts)
        base = base[: len(base) - (len(text(prefix)) - 1)]
        for name in names or [[]]:
            hit = resolve(files, "/".join(base), [*parts, *name]) or resolve(
                files, "/".join(base), parts
            )
            if hit:
                found.append((hit, False))
        return found
    parts = dotted(module)
    for name in names or [[]]:
        hit = resolve_absolute(files, roots, [*parts, *name]) or resolve_absolute(
            files, roots, parts
        )
        found.append((hit, False) if hit else (parts[0] if parts else "", True))
    return found


def deepest(files: set[str], roots: tuple[str, ...], parts: list[str]) -> tuple[str, bool]:
    for size in range(len(parts), 0, -1):
        hit = resolve_absolute(files, roots, parts[:size])
        if hit:
            return hit, False
    return (parts[0] if parts else ""), True


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    files = {rel for rel in walk_files(root, config) if rel.endswith(".py")}
    roots = config.python_roots if config.python_roots is not None else detect_roots(files)
    modules: list[Module] = []
    edges: list[Edge] = []
    for rel in sorted(files):
        source = (root / rel).read_bytes()
        modules.append(("py", rel, unit_of(rel, config.unit_depth), len(source.splitlines())))
        edges.extend(file_edges(rel, source, files, roots))
    insert_many(con, "INSERT INTO modules VALUES (?, ?, ?, ?)", modules)
    insert_many(con, "INSERT INTO module_edges VALUES (?, ?, ?, ?, ?)", edges)
    return len(edges)
