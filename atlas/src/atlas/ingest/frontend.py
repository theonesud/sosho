from dataclasses import dataclass
from pathlib import Path

import duckdb
from tree_sitter import Node

from atlas.config import Config
from atlas.ingest.files import insert_many, walk_files
from atlas.ingest.parse import line_of, parse, text, walk
from atlas.ingest.paths import join, normalize

METHODS = ("get", "post", "put", "patch", "delete")
ENV_OBJECTS = ("process.env", "import.meta.env")
VITE_BUILTINS = ("MODE", "DEV", "PROD", "SSR", "BASE_URL")
SPEC_MARK = "\x00"
Consts = dict[str, str]
Edge = tuple[str | None, str, str, str, int]
Env = tuple[str, str, int]


@dataclass(frozen=True)
class Source:
    rel: str
    root: Node


def is_ts_source(rel: str) -> bool:
    if not rel.endswith((".ts", ".tsx")) or rel.endswith(".d.ts"):
        return False
    return ".test." not in rel and ".spec." not in rel


def render(node: Node | None, consts: Consts) -> tuple[str, bool] | None:
    if node is None:
        return None
    if node.type == "string":
        return "".join(text(c) for c in node.children if c.type == "string_fragment"), True
    if node.type == "identifier":
        return (consts[text(node)], True) if text(node) in consts else None
    if node.type == "parenthesized_expression" and node.named_children:
        return render(node.named_children[0], consts)
    if node.type == "binary_expression" and text(node.child_by_field_name("operator")) == "+":
        left = render(node.child_by_field_name("left"), consts)
        right = render(node.child_by_field_name("right"), consts)
        parts = [part or ("{param}", False) for part in (left, right)]
        return parts[0][0] + parts[1][0], all(part[1] for part in parts)
    return render_template(node, consts) if node.type == "template_string" else None


def render_template(node: Node, consts: Consts) -> tuple[str, bool]:
    out, complete = "", True
    for child in node.named_children:
        if child.type == "string_fragment":
            out += text(child)
        elif child.type == "template_substitution" and child.named_children:
            inner = child.named_children[0]
            value = render(inner, consts)
            if value is not None:
                out += value[0]
                complete = complete and value[1]
            elif inner.type == "member_expression" and text(inner).endswith(".path"):
                out += SPEC_MARK
                complete = False
            else:
                out += "{param}"
                complete = False
    return out, complete


def collect_consts(sources: list[Source]) -> dict[str, Consts]:
    exported: Consts = {}
    per_file: dict[str, Consts] = {s.rel: {} for s in sources}
    for _ in range(3):
        for source in sources:
            consts = per_file[source.rel]
            merged = {**exported, **consts}
            for node in walk(source.root):
                if node.type != "variable_declarator":
                    continue
                name = node.child_by_field_name("name")
                if name is None or name.type != "identifier":
                    continue
                value = render(node.child_by_field_name("value"), merged)
                if value is not None and value[1] and text(name) not in consts:
                    consts[text(name)] = value[0]
                    is_export = (
                        node.parent is not None
                        and node.parent.parent is not None
                        and node.parent.parent.type == "export_statement"
                    )
                    if is_export:
                        exported.setdefault(text(name), value[0])
    return {rel: {**exported, **consts} for rel, consts in per_file.items()}


def pair_string(obj: Node, key: str, consts: Consts) -> str | None:
    for pair in obj.named_children:
        if pair.type == "pair" and text(pair.child_by_field_name("key")) == key:
            value = render(pair.child_by_field_name("value"), consts)
            return value[0] if value is not None else None
    return None


def method_from(call: Node, name: str, consts: Consts) -> str | None:
    if name.lower() in METHODS:
        return name.upper()
    args = call.child_by_field_name("arguments")
    for arg in args.named_children if args is not None else []:
        if arg.type == "object":
            value = pair_string(arg, "method", consts)
            if value:
                return value.upper()
    return None


def file_prefix(root: Node, consts: Consts) -> str | None:
    for node in walk(root):
        if node.type == "template_string":
            value = render(node, consts)
            if value is not None and SPEC_MARK in value[0]:
                head = value[0].split(SPEC_MARK, 1)[0]
                if head.startswith("/"):
                    return head
    return None


def env_name(node: Node) -> str | None:
    if node.type == "member_expression":
        if text(node.child_by_field_name("object")) in ENV_OBJECTS:
            return text(node.child_by_field_name("property"))
    elif node.type == "subscript_expression":
        index = node.child_by_field_name("index")
        is_env = text(node.child_by_field_name("object")) in ENV_OBJECTS
        if is_env and index is not None and index.type == "string":
            return "".join(text(c) for c in index.children if c.type == "string_fragment")
    return None


def destructured(node: Node) -> list[tuple[str, int]]:
    pattern, value = node.child_by_field_name("name"), node.child_by_field_name("value")
    if pattern is None or value is None or pattern.type != "object_pattern":
        return []
    if text(value) not in ENV_OBJECTS:
        return []
    found: list[tuple[str, int]] = []
    for item in pattern.named_children:
        if item.type == "shorthand_property_identifier_pattern":
            found.append((text(item), line_of(item)))
        elif item.type == "pair_pattern":
            found.append((text(item.child_by_field_name("key")), line_of(item)))
    return found


def scan_source(source: Source, consts: Consts, config: Config) -> tuple[list[Edge], list[Env]]:
    prefix = file_prefix(source.root, consts)
    api = config.api_prefix + "/"
    seen: set[int] = set()
    edges: list[Edge] = []
    envs: list[Env] = []

    def add(method: str | None, raw: str, node: Node, spec: bool) -> None:
        if SPEC_MARK in raw or not raw.startswith("/"):
            return
        if spec and prefix and not raw.startswith(api):
            raw = join(prefix, raw)
        edges.append((method, raw, normalize(raw, config.api_prefix), source.rel, line_of(node)))

    for node in walk(source.root):
        if node.type == "call_expression":
            func = node.child_by_field_name("function")
            args = node.child_by_field_name("arguments")
            name = ""
            if func is not None and func.type == "identifier":
                name = text(func)
            elif func is not None and func.type == "member_expression":
                name = text(func.child_by_field_name("property"))
            if name in config.fetch_wrappers and args is not None and args.named_children:
                first = args.named_children[0]
                value = render(first, consts)
                seen.add(first.id)
                if value is not None:
                    method = method_from(node, name, consts)
                    add(method, value[0], first, name.lower() in METHODS)
        elif node.type == "object" and prefix is not None:
            path = next(
                (p for p in node.named_children if text(p.child_by_field_name("key")) == "path"),
                None,
            )
            value = render(path.child_by_field_name("value"), consts) if path else None
            if path is not None and value is not None:
                seen.add(path.id)
                method = pair_string(node, "method", consts)
                add(method.upper() if method else None, value[0], path, True)
        elif node.type in ("string", "template_string") and node.id not in seen:
            parent = node.parent.type if node.parent is not None else ""
            value = render(node, consts)
            skip_parent = parent in (
                "import_statement",
                "export_statement",
                "literal_type",
                "type_annotation",
                "jsx_text",
            ) or (
                parent == "pair"
                and node.parent is not None
                and node.parent.child_by_field_name("key") == node
            )
            if not skip_parent and value is not None and value[0].startswith(api):
                raw = (
                    value[0] + "{param}"
                    if node.type == "string" and value[0].endswith("/")
                    else value[0]
                )
                add(None, raw, node, False)
        name_found = env_name(node)
        builtin = text(node).startswith("import.meta.env") and name_found in VITE_BUILTINS
        if name_found and not builtin:
            envs.append((name_found, source.rel, line_of(node)))
        if node.type == "variable_declarator":
            envs.extend((n, source.rel, line) for n, line in destructured(node))
    return edges, envs


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    sources = [
        Source(
            rel, parse("tsx" if rel.endswith(".tsx") else "typescript", (root / rel).read_bytes())
        )
        for rel in walk_files(root, config)
        if is_ts_source(rel)
    ]
    consts = collect_consts(sources)
    rows = 0
    for source in sources:
        edges, envs = scan_source(source, consts[source.rel], config)
        insert_many(
            con,
            "INSERT INTO api_edges VALUES ('frontend', ?, ?, ?, ?, ?)",
            edges,
        )
        insert_many(con, "INSERT INTO env_vars VALUES (?, 'read_ts', ?, ?)", envs)
        rows += len(edges) + len(envs)
    return rows
