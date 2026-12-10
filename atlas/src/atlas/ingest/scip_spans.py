from pathlib import Path
from typing import NamedTuple

from tree_sitter import Node

from atlas.ingest.parse import parse, text, walk

Point = tuple[int, int]
NAME_FIELD = {
    "function_declaration": "name",
    "generator_function_declaration": "name",
    "class_declaration": "name",
    "abstract_class_declaration": "name",
    "method_definition": "name",
    "interface_declaration": "name",
    "type_alias_declaration": "name",
    "enum_declaration": "name",
    "variable_declarator": "name",
    "public_field_definition": "name",
    "property_signature": "name",
    "method_signature": "name",
    "function_signature": "name",
    "pair": "key",
}
TSX_SUFFIXES = (".tsx", ".jsx")


class Span(NamedTuple):
    start: Point
    end: Point
    name: str


def point_of(node: Node) -> Point:
    return node.start_point.row, node.start_point.column


def definition_spans(path: Path) -> dict[Point, Span]:
    language = "tsx" if path.suffix in TSX_SUFFIXES else "typescript"
    found: dict[Point, Span] = {}
    for node in walk(parse(language, path.read_bytes())):
        if node.type == "shorthand_property_identifier":
            name = node
        else:
            field = NAME_FIELD.get(node.type)
            name = node.child_by_field_name(field) if field else None
        if name is not None:
            found[point_of(name)] = Span(
                point_of(node), (node.end_point.row, node.end_point.column), text(name)
            )
    return found
