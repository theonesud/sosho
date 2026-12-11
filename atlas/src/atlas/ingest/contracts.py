import re
from dataclasses import dataclass, field
from pathlib import Path

import duckdb
from tree_sitter import Node

from atlas.config import Config
from atlas.ingest.exclusions import is_test_file
from atlas.ingest.files import copy_rows, walk_files
from atlas.ingest.frontend import is_ts_source
from atlas.ingest.parse import line_of, parse, text, walk
from atlas.ingest.pydantic_models import Catalog, analyze, build_catalog, route_types
from atlas.ingest.zod_schemas import Ctx, Defs, Schema, schema_of

SchemaRow = tuple[str, str, str, str, bool, str, int]
ContractRow = tuple[str, str, str | None, str | None, str, int, str, int, bool]
Route = tuple[str, str, str, int]
Span = tuple[str, int, int]
ARRAY = "[]"


@dataclass(frozen=True)
class Call:
    file: str
    line: int
    method: str | None
    path_norm: str
    schema: Schema


@dataclass
class Collected:
    schemas: dict[tuple[str, str], list[SchemaRow]] = field(
        default_factory=dict[tuple[str, str], list[SchemaRow]]
    )
    contracts: list[ContractRow] = field(default_factory=list[ContractRow])


def root_of(schema: Schema) -> tuple[Schema, bool]:
    if schema.kind == "array" and schema.item is not None:
        return schema.item, True
    return schema, False


def schema_name(schema: Schema) -> str | None:
    if schema.name:
        return schema.name
    if schema.kind == "unknown":
        return None
    return f"<inline:{schema.file}:{schema.line}>" if schema.file else "<inline>"


def call_spans(sources: dict[str, Node]) -> dict[tuple[str, str], list[Span]]:
    spans: dict[tuple[str, str], list[Span]] = {}
    for file, tree in sources.items():
        for node in walk(tree):
            name, value = node.child_by_field_name("name"), node.child_by_field_name("value")
            if node.type != "variable_declarator" or name is None or value is None:
                continue
            if value.type != "object":
                continue
            for pair in value.named_children:
                key = pair.child_by_field_name("key")
                if pair.type == "pair" and key is not None:
                    span = (file, line_of(pair), pair.end_point.row + 1)
                    spans.setdefault((text(name), text(key)), []).append(span)
    return spans


def find_calls(
    sources: dict[str, Node],
    defs: Defs,
    spans: dict[tuple[str, str], list[Span]],
    edges: dict[str, list[tuple[int, str | None, str]]],
) -> list[Call]:
    found: list[Call] = []
    for file, tree in sources.items():
        for node in walk(tree):
            args = node.child_by_field_name("arguments")
            if node.type != "call_expression" or args is None or len(args.named_children) < 2:
                continue
            spec, schema_node = args.named_children[0], args.named_children[1]
            func = spec.child_by_field_name("function") if spec.type == "call_expression" else None
            owner = func.child_by_field_name("object") if func is not None else None
            if func is None or owner is None or func.type != "member_expression":
                continue
            key = (text(owner), text(func.child_by_field_name("property")))
            schema = schema_of(schema_node, Ctx(file, defs))
            for span_file, start, end in spans.get(key, []):
                found.extend(
                    Call(span_file, line, method, norm, schema)
                    for line, method, norm in edges.get(span_file, [])
                    if start <= line <= end
                )
    return found


def nullable(type_text: str) -> bool:
    return re.search(r"\bNone\b|\bOptional\[", type_text) is not None


def backend_rows(name: str, catalog: Catalog, out: Collected, response: bool = True) -> None:
    key = ("backend", name)
    if key in out.schemas:
        return
    model = catalog.models[name]
    out.schemas[key] = [
        (
            "backend",
            name,
            f.wire,
            analyze(f.type_text, catalog).kind,
            nullable(f.type_text) if response else f.optional,
            model.file,
            f.line,
        )
        for f in model.fields
    ]


def frontend_rows(schema: Schema, out: Collected) -> None:
    name = schema_name(schema)
    key = ("frontend", name or "")
    if not name or key in out.schemas or schema.kind != "object":
        return
    out.schemas[key] = [
        (
            "frontend",
            name,
            f.name,
            f.schema.kind,
            f.optional or f.schema.nullable,
            f.file,
            f.line,
        )
        for f in schema.fields.values()
    ]


def nested_contracts(
    route: Route, model: str, schema: Schema, catalog: Catalog, out: Collected
) -> None:
    seen = {(c[0], c[1], c[2] or "", c[3] or "") for c in out.contracts}
    method, norm, _, _ = route

    def walk_nested(cur_model: str, cur_schema: Schema, depth: int) -> None:
        if depth >= 4:
            return
        for entry in catalog.models[cur_model].fields:
            typ = analyze(entry.type_text, catalog)
            match = cur_schema.fields.get(entry.wire)
            if typ.model is None or match is None:
                continue
            child, _ = root_of(match.schema)
            child_name = schema_name(child)
            if child.kind != "object" or not child_name:
                continue
            if (method, norm, typ.model, child_name) in seen:
                continue
            seen.add((method, norm, typ.model, child_name))
            backend_rows(typ.model, catalog, out)
            frontend_rows(child, out)
            b_file = catalog.models[cur_model].file
            out.contracts.append(
                (
                    method,
                    norm,
                    typ.model,
                    child_name,
                    b_file,
                    entry.line,
                    match.file,
                    match.line,
                    child.strict,
                )
            )
            walk_nested(typ.model, child, depth + 1)

    walk_nested(model, schema, 0)


def contract_rows(
    routes: list[Route],
    types: dict[tuple[str, int, str], tuple[str | None, bool]],
    calls: list[Call],
    catalog: Catalog,
) -> Collected:
    out = Collected()
    seen: set[tuple[str, str, str | None, str | None]] = set()
    for route in routes:
        method, norm, file, line = route
        model, is_array = types[(file, line, method)]
        for call in calls:
            if call.path_norm != norm or call.method not in (None, method):
                continue
            target, array = root_of(call.schema)
            name = schema_name(target)
            if name is None:
                continue
            b_name = model + ARRAY if model and is_array else model
            f_name = name + ARRAY if array else name
            if (method, norm, b_name, f_name) in seen:
                continue
            seen.add((method, norm, b_name, f_name))
            out.contracts.append(
                (method, norm, b_name, f_name, file, line, call.file, call.line, target.strict)
            )
            if model:
                backend_rows(model, catalog, out)
            frontend_rows(target, out)
            if model and target.kind == "object":
                nested_contracts(route, model, target, catalog, out)
    return out


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    files = list(walk_files(root, config))
    python = [f for f in files if f.endswith(".py") and not is_test_file(f, config)]
    catalog = build_catalog(root, python)
    routes: list[Route] = [
        (str(m), str(n), str(f), int(line))
        for m, n, f, line in con.execute(
            "SELECT method, path_norm, file, line FROM api_edges WHERE side = 'backend'"
            " ORDER BY file, line, path_norm"
        ).fetchall()
    ]
    trees: dict[str, Node] = {}
    types: dict[tuple[str, int, str], tuple[str | None, bool]] = {}
    requests: set[str] = set()
    for method, _, file, line in routes:
        if file not in trees:
            trees[file] = parse("python", (root / file).read_bytes())
        found = route_types(trees[file], line, catalog)
        response = found.response
        types[(file, line, method)] = (
            (response.model, response.array) if response is not None else (None, False)
        )
        if found.request:
            requests.add(found.request)
    sources = {
        rel: parse("tsx" if rel.endswith(".tsx") else "typescript", (root / rel).read_bytes())
        for rel in files
        if is_ts_source(rel)
    }
    defs = Defs()
    for rel, tree in sources.items():
        defs.add(rel, tree)
    edges: dict[str, list[tuple[int, str | None, str]]] = {}
    for method, norm, file, line in con.execute(
        "SELECT method, path_norm, file, line FROM api_edges WHERE side = 'frontend'"
    ).fetchall():
        edges.setdefault(str(file), []).append((int(line), method, str(norm)))
    calls = find_calls(sources, defs, call_spans(sources), edges)
    out = contract_rows(routes, types, calls, catalog)
    for name in sorted(requests):
        backend_rows(name, catalog, out, response=False)
    rows = [row for key in sorted(out.schemas) for row in out.schemas[key]]
    copy_rows(con, "api_schemas", rows)
    copy_rows(con, "api_contracts", out.contracts)
    return len(out.contracts)
