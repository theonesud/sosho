from pathlib import Path

import duckdb
from tree_sitter import Node

from atlas.config import Config
from atlas.ingest.exclusions import is_test_file
from atlas.ingest.files import copy_rows, walk_files
from atlas.ingest.parse import line_of, parse, text, walk

Row = tuple[str, str, str, int, int, int, int, int, int, bool]
Found = tuple[Node, str, Node | None]

PY_BRANCH = frozenset(
    (
        "if_statement",
        "elif_clause",
        "for_statement",
        "while_statement",
        "case_clause",
        "except_clause",
        "except_group_clause",
        "conditional_expression",
        "boolean_operator",
        "if_clause",
    )
)
TS_BRANCH = frozenset(
    (
        "if_statement",
        "for_statement",
        "for_in_statement",
        "while_statement",
        "do_statement",
        "switch_case",
        "catch_clause",
        "ternary_expression",
    )
)
PY_BLOCK = frozenset(
    (
        "if_statement",
        "for_statement",
        "while_statement",
        "try_statement",
        "with_statement",
        "match_statement",
    )
)
TS_BLOCK = frozenset(
    (
        "if_statement",
        "for_statement",
        "for_in_statement",
        "while_statement",
        "do_statement",
        "switch_statement",
        "try_statement",
    )
)
TS_LOGICAL = frozenset(("&&", "||", "??"))
TS_NAMED_VALUE = frozenset(("variable_declarator", "public_field_definition", "pair"))
TS_FUNCTION_VALUES = frozenset(("arrow_function", "function_expression", "function"))
SELF_NAMES = frozenset(("self", "cls"))
SUFFIX_LANG = {".py": "py", ".ts": "ts", ".tsx": "ts"}
GRAMMAR = {".py": "python", ".ts": "typescript", ".tsx": "tsx"}


def python_found(tree: Node) -> list[Found]:
    return [
        (n, text(n.child_by_field_name("name")), n.child_by_field_name("parameters"))
        for n in walk(tree)
        if n.type == "function_definition"
    ]


def ts_value(node: Node) -> Node | None:
    value = node.child_by_field_name("value")
    return value if value is not None and value.type in TS_FUNCTION_VALUES else None


def ts_found(tree: Node) -> list[Found]:
    found: list[Found] = []
    for n in walk(tree):
        if n.type in (
            "function_declaration",
            "generator_function_declaration",
            "method_definition",
        ):
            found.append((n, text(n.child_by_field_name("name")), params_node(n)))
        elif n.type in TS_NAMED_VALUE and (value := ts_value(n)) is not None:
            found.append(
                (
                    value,
                    text(n.child_by_field_name("name") or n.child_by_field_name("key")),
                    params_node(value),
                )
            )
    return found


def params_node(node: Node) -> Node | None:
    return node.child_by_field_name("parameters") or node.child_by_field_name("parameter")


def count_params(params: Node | None, lang: str) -> int:
    if params is None:
        return 0
    if params.type == "identifier":
        return 1
    items = [c for c in params.named_children if c.type != "comment"]
    if lang == "py" and items and text(items[0]) in SELF_NAMES:
        items = items[1:]
    return len(items)


def is_branch(node: Node, lang: str) -> bool:
    if lang == "py":
        return node.type in PY_BRANCH
    if node.type == "binary_expression":
        operator = node.child_by_field_name("operator")
        return text(operator) in TS_LOGICAL
    return node.type in TS_BRANCH


def is_block(node: Node, lang: str) -> bool:
    if lang == "py":
        return node.type in PY_BLOCK
    return node.type in TS_BLOCK and not (
        node.type == "if_statement"
        and node.parent is not None
        and node.parent.type == "else_clause"
    )


def measure(root: Node, lang: str, owned: set[int]) -> tuple[int, int]:
    branches = 1
    deepest = 0
    stack: list[tuple[Node, int]] = [(root, 0)]
    while stack:
        node, depth = stack.pop()
        if node.id != root.id and node.id in owned:
            continue
        if is_branch(node, lang):
            branches += 1
        if is_block(node, lang):
            depth += 1
            deepest = max(deepest, depth)
        stack.extend((child, depth) for child in node.children)
    return branches, deepest


def file_rows(rel: str, source: bytes, lang: str, config: Config) -> list[Row]:
    suffix = Path(rel).suffix
    tree = parse(GRAMMAR[suffix], source)
    found = python_found(tree) if lang == "py" else ts_found(tree)
    owned = {node.id for node, _, _ in found}
    test = is_test_file(rel, config)
    rows: list[Row] = []
    for node, name, params in found:
        branches, depth = measure(node, lang, owned)
        start, end = line_of(node), node.end_point.row + 1
        size = end - start + 1
        rows.append(
            (lang, rel, name, start, end, size, count_params(params, lang), branches, depth, test)
        )
    return rows


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    rows: list[Row] = []
    for rel in walk_files(root, config):
        suffix = Path(rel).suffix
        if suffix in SUFFIX_LANG and not rel.endswith(".d.ts"):
            rows.extend(file_rows(rel, (root / rel).read_bytes(), SUFFIX_LANG[suffix], config))
    copy_rows(con, "functions", rows)
    limits = (
        ("long_function", config.long_function_loc),
        ("complex_function", config.complex_function_branches),
        ("deep_nesting", config.deep_nesting_depth),
        ("many_params", config.many_params_count),
        ("large_file", config.large_file_loc),
    )
    copy_rows(con, "limits", limits)
    return len(rows)
