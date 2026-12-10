from dataclasses import dataclass
from pathlib import Path

import duckdb
from tree_sitter import Node

from atlas.config import Config
from atlas.ingest.files import unit_of
from atlas.ingest.parse import line_of, parse, text, walk


@dataclass(frozen=True)
class Exclusions:
    decorators: tuple[str, ...] = (
        "field_validator",
        "model_validator",
        "validator",
        "root_validator",
        "field_serializer",
        "model_serializer",
        "computed_field",
        "command",
        "callback",
        "fixture",
        "exception_handler",
        "on_event",
        "middleware",
        "hookimpl",
    )
    protocol_bases: tuple[str, ...] = ("Protocol", "ABC")
    file_names: tuple[str, ...] = ("__init__.py", "conftest.py", "main.tsx")
    file_suffixes: tuple[str, ...] = (".d.ts",)
    test_unit_suffix: str = ":tests"
    test_unit_dir: str = "tests"


EXCLUSIONS = Exclusions()

Mark = tuple[str, str, str]


def is_test_file(file: str, config: Config) -> bool:
    unit = unit_of(file, config.unit_depth)
    return unit.endswith(EXCLUSIONS.test_unit_suffix) or unit.split("/")[-1] == (
        EXCLUSIONS.test_unit_dir
    )


def file_reason(file: str, config: Config) -> str | None:
    if is_test_file(file, config):
        return "test_file"
    if Path(file).name in EXCLUSIONS.file_names:
        return "entry_file"
    if file.endswith(EXCLUSIONS.file_suffixes):
        return "declaration_file"
    return None


def decorator_name(node: Node) -> str:
    target = next((c for c in node.named_children), None)
    if target is not None and target.type == "call":
        target = target.child_by_field_name("function")
    return text(target).split(".")[-1] if target is not None else ""


def base_names(cls: Node) -> list[str]:
    bases = cls.child_by_field_name("superclasses")
    if bases is None:
        return []
    return [text(c).split(".")[-1] for c in bases.named_children if c.type != "keyword_argument"]


def methods_of(cls: Node) -> list[Node]:
    body = cls.child_by_field_name("body")
    found: list[Node] = []
    for child in body.named_children if body is not None else []:
        node = (
            child.child_by_field_name("definition")
            if child.type == "decorated_definition"
            else child
        )
        if node is not None and node.type == "function_definition":
            found.append(node)
    return found


def decorator_marks(tree: Node, routes: set[int]) -> dict[int, str]:
    found: dict[int, str] = {}
    for node in walk(tree):
        if node.type != "decorated_definition":
            continue
        definition = node.child_by_field_name("definition")
        name = definition.child_by_field_name("name") if definition is not None else None
        if name is None:
            continue
        for child in node.named_children:
            if child.type != "decorator":
                continue
            if line_of(child) in routes:
                found[line_of(name)] = "route_handler"
            elif decorator_name(child) in EXCLUSIONS.decorators:
                found[line_of(name)] = "decorated_entrypoint"
    return found


def class_nodes(trees: dict[str, Node]) -> list[tuple[str, Node]]:
    return [(f, n) for f, t in trees.items() for n in walk(t) if n.type == "class_definition"]


def inherited_names(classes: list[tuple[str, Node]]) -> tuple[set[str], set[str]]:
    based = {b for _, node in classes for b in base_names(node)}
    protocol: set[str] = set()
    inherited: set[str] = set()
    for _, node in classes:
        names = {text(m.child_by_field_name("name")) for m in methods_of(node)}
        if set(base_names(node)) & set(EXCLUSIONS.protocol_bases):
            protocol |= names
        if text(node.child_by_field_name("name")) in based:
            inherited |= names
    return protocol, inherited


def python_marks(
    root: Path, files: list[str], routes: dict[str, set[int]]
) -> dict[str, dict[int, str]]:
    trees = {f: parse("python", (root / f).read_bytes()) for f in files}
    classes = class_nodes(trees)
    protocol, inherited = inherited_names(classes)
    out = {f: decorator_marks(t, routes.get(f, set())) for f, t in trees.items()}
    for file, node in classes:
        has_bases = bool(base_names(node))
        for method in methods_of(node):
            name_node = method.child_by_field_name("name")
            if name_node is None:
                continue
            if text(name_node) in protocol or (has_bases and text(name_node) in inherited):
                out[file].setdefault(line_of(name_node), "overrides_base")
    return out


def route_lines(con: duckdb.DuckDBPyConnection) -> dict[str, set[int]]:
    out: dict[str, set[int]] = {}
    for file, line in con.execute(
        "SELECT file, line FROM api_edges WHERE side = 'backend'"
    ).fetchall():
        out.setdefault(str(file), set()).add(int(line))
    return out
