from collections.abc import Iterator

from tree_sitter import Node, Parser
from tree_sitter_language_pack import get_language

_parsers: dict[str, Parser] = {}


def parse(language: str, source: bytes) -> Node:
    parser = _parsers.get(language)
    if parser is None:
        parser = Parser(get_language(language))
        _parsers[language] = parser
    return parser.parse(source).root_node


def walk(node: Node) -> Iterator[Node]:
    stack = [node]
    while stack:
        current = stack.pop()
        yield current
        stack.extend(reversed(current.children))


def text(node: Node | None) -> str:
    if node is None or node.text is None:
        return ""
    return node.text.decode("utf-8", errors="replace")


def line_of(node: Node) -> int:
    return node.start_point.row + 1
