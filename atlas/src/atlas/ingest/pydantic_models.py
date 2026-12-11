import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import NamedTuple

from tree_sitter import Node

from atlas.ingest.backend import keyword, positional, string_value
from atlas.ingest.parse import line_of, parse, text, walk

ENUM_BASES = ("Enum", "StrEnum", "IntEnum", "IntFlag", "Flag")
KIND_NAMES = {
    "str": "string",
    "bytes": "string",
    "datetime": "string",
    "date": "string",
    "time": "string",
    "UUID": "string",
    "Path": "string",
    "int": "number",
    "float": "number",
    "Decimal": "number",
    "bool": "boolean",
    "list": "array",
    "set": "array",
    "frozenset": "array",
    "tuple": "array",
    "Sequence": "array",
    "Iterable": "array",
    "dict": "object",
    "Mapping": "object",
    "Literal": "enum",
}
WRAPPERS = ("Optional", "Annotated", "Final", "Required", "NotRequired", "ReadOnly")
ARRAYS = ("list", "set", "frozenset", "Sequence", "Iterable", "tuple")
SNAKE_PART = re.compile(r"_+([a-z0-9])")


@dataclass
class ModelField:
    name: str
    wire: str
    type_text: str
    optional: bool
    line: int


@dataclass
class Model:
    name: str
    file: str
    line: int
    bases: list[str]
    own: list[ModelField]
    fields: list[ModelField] = field(default_factory=list[ModelField])
    resolved: bool = False
    generator: str | None = None
    by_name: bool = False


@dataclass
class Catalog:
    models: dict[str, Model] = field(default_factory=dict[str, Model])
    scoped: dict[tuple[str, str], Model] = field(default_factory=dict[tuple[str, str], Model])
    enums: set[str] = field(default_factory=set[str])
    aliases: dict[str, str] = field(default_factory=dict[str, str])


def to_camel(name: str) -> str:
    return SNAKE_PART.sub(lambda m: m.group(1).upper(), name.strip("_"))


def to_pascal(name: str) -> str:
    camel = to_camel(name)
    return camel[:1].upper() + camel[1:]


def generated(name: str, generator: str | None) -> str:
    if generator == "to_camel":
        return to_camel(name)
    if generator == "to_pascal":
        return to_pascal(name)
    return name


def config_values(cls: Node) -> dict[str, str]:
    body = cls.child_by_field_name("body")
    found: dict[str, str] = {}
    for stmt in body.named_children if body is not None else []:
        node = stmt.named_children[0] if stmt.type == "expression_statement" else stmt
        if node.type != "assignment" or text(node.child_by_field_name("left")) != "model_config":
            continue
        value = node.child_by_field_name("right")
        if value is not None and value.type == "call":
            args = value.child_by_field_name("arguments")
            for arg in args.named_children if args is not None else []:
                if arg.type == "keyword_argument":
                    name = text(arg.child_by_field_name("name"))
                    found[name] = text(arg.child_by_field_name("value"))
    return found


def field_call(right: Node | None) -> Node | None:
    if (
        right is not None
        and right.type == "call"
        and text(right.child_by_field_name("function")).endswith("Field")
    ):
        return right
    return None


def has_default(right: Node | None) -> bool:
    if right is None:
        return False
    call = field_call(right)
    if call is None:
        return True
    first = positional(call)
    if first and text(first[0]) != "...":
        return True
    return any(keyword(call, key) is not None for key in ("default", "default_factory"))


def wire_name(name: str, right: Node | None) -> str:
    call = field_call(right)
    for key in ("serialization_alias", "alias"):
        alias = string_value(keyword(call, key)) if call is not None else None
        if alias:
            return alias
    return name


def class_fields(cls: Node) -> list[ModelField]:
    body = cls.child_by_field_name("body")
    found: list[ModelField] = []
    for stmt in body.named_children if body is not None else []:
        node = stmt.named_children[0] if stmt.type == "expression_statement" else stmt
        kind = node.child_by_field_name("type")
        if node.type != "assignment" or kind is None:
            continue
        name = text(node.child_by_field_name("left"))
        if name.startswith("_") or name == "model_config" or "ClassVar" in text(kind):
            continue
        right = node.child_by_field_name("right")
        type_text = text(kind)
        optional = has_default(right) or bool(re.search(r"\bNone\b", type_text))
        found.append(ModelField(name, wire_name(name, right), type_text, optional, line_of(node)))
    return found


def base_list(cls: Node) -> list[str]:
    bases = cls.child_by_field_name("superclasses")
    if bases is None:
        return []
    return [text(c).split(".")[-1] for c in bases.named_children if c.type != "keyword_argument"]


def scan_module(rel: str, tree: Node, catalog: Catalog) -> list[tuple[Model, dict[str, str]]]:
    found: list[tuple[Model, dict[str, str]]] = []
    for node in tree.named_children:
        inner = node.named_children[0] if node.type == "expression_statement" else node
        if inner.type == "type_alias_statement":
            left, right = inner.named_children[0], inner.named_children[-1]
            catalog.aliases.setdefault(text(left), text(right))
        elif inner.type == "assignment" and inner.child_by_field_name("right") is not None:
            left = inner.child_by_field_name("left")
            right = inner.child_by_field_name("right")
            if (
                left is not None
                and left.type == "identifier"
                and text(right).startswith("Literal[")
            ):
                catalog.aliases.setdefault(text(left), text(right))
    for node in walk(tree):
        if node.type != "class_definition":
            continue
        name = text(node.child_by_field_name("name"))
        bases = base_list(node)
        if set(bases) & set(ENUM_BASES):
            catalog.enums.add(name)
        model = Model(name, rel, line_of(node), bases, class_fields(node))
        found.append((model, config_values(node)))
    return found


def lookup_model(name: str, catalog: Catalog, file: str | None = None) -> Model | None:
    if file is not None and (file, name) in catalog.scoped:
        return catalog.scoped[(file, name)]
    return catalog.models.get(name)


def is_model(
    name: str, catalog: Catalog, seen: frozenset[str] = frozenset(), file: str | None = None
) -> bool:
    model = lookup_model(name, catalog, file)
    if model is None or name in seen:
        return False
    return "BaseModel" in model.bases or any(
        is_model(b, catalog, seen | {name}, model.file) for b in model.bases
    )


def resolve(
    key: tuple[str, str], catalog: Catalog, configs: dict[tuple[str, str], dict[str, str]]
) -> Model:
    model = catalog.scoped[key]
    if model.resolved:
        return model
    model.resolved = True
    config = configs[key]
    generator = config.get("alias_generator")
    by_name = config.get("populate_by_name") == "True"
    own_names = {f.name for f in model.own}
    inherited: dict[str, ModelField] = {}
    for base in model.bases:
        parent_model = lookup_model(base, catalog, model.file)
        if parent_model is not None and base != model.name:
            parent = resolve((parent_model.file, parent_model.name), catalog, configs)
            inherited.update({f.name: f for f in parent.fields if f.name not in own_names})
            generator = generator or parent.generator
            by_name = by_name or parent.by_name
    model.generator, model.by_name = generator, by_name
    renamed = [
        ModelField(f.name, f.wire, f.type_text, f.optional, f.line)
        if f.wire != f.name
        else ModelField(f.name, generated(f.name, generator), f.type_text, f.optional, f.line)
        for f in model.own
    ]
    model.fields = [*inherited.values(), *renamed]
    return model


class Typ(NamedTuple):
    kind: str
    model: str | None
    array: bool


UNKNOWN = Typ("unknown", None, False)
GENERIC = re.compile(r"^([\w.]+)\[(.*)\]$", re.DOTALL)


def split_top(source: str, sep: str) -> list[str]:
    parts: list[str] = []
    depth, start = 0, 0
    for index, char in enumerate(source):
        if char in "[(":
            depth += 1
        elif char in "])":
            depth -= 1
        elif char == sep and depth == 0:
            parts.append(source[start:index].strip())
            start = index + 1
    parts.append(source[start:].strip())
    return parts


def analyze(source: str, catalog: Catalog, depth: int = 0, file: str | None = None) -> Typ:
    source = source.strip().strip("'\"")
    parts = [p for p in split_top(source, "|") if p != "None"]
    if not parts:
        return UNKNOWN
    if len(parts) == 1:
        return analyze_part(parts[0], catalog, depth, file)
    kinds = {analyze_part(p, catalog, depth, file) for p in parts}
    return kinds.pop() if len(kinds) == 1 else UNKNOWN


def analyze_part(part: str, catalog: Catalog, depth: int, file: str | None = None) -> Typ:
    found = GENERIC.match(part)
    name = (found.group(1) if found else part).split(".")[-1]
    args = split_top(found.group(2), ",") if found else []
    if name in WRAPPERS and args:
        return analyze(args[0], catalog, depth, file)
    if name in ARRAYS:
        inner = analyze(args[0], catalog, depth, file) if args else UNKNOWN
        return Typ("array", inner.model, True)
    if name in catalog.aliases and depth < 3:
        return analyze(catalog.aliases[name], catalog, depth + 1, file)
    if name in catalog.enums:
        return Typ("enum", None, False)
    if is_model(name, catalog, file=file):
        return Typ("object", name, False)
    return Typ(KIND_NAMES.get(name, "unknown"), None, False)


def build_catalog(root: Path, files: list[str]) -> Catalog:
    catalog = Catalog()
    configs: dict[tuple[str, str], dict[str, str]] = {}
    for rel in files:
        for model, config in scan_module(rel, parse("python", (root / rel).read_bytes()), catalog):
            key = (model.file, model.name)
            catalog.scoped[key] = model
            catalog.models.setdefault(model.name, model)
            configs.setdefault(key, config)
    for key in list(catalog.scoped):
        resolve(key, catalog, configs)
    return catalog


class RouteTypes(NamedTuple):
    response: Typ | None
    request: str | None


def route_function(tree: Node, line: int) -> tuple[Node, Node | None] | None:
    for node in walk(tree):
        if node.type != "decorated_definition":
            continue
        definition = node.child_by_field_name("definition")
        for child in node.named_children:
            if child.type == "decorator" and line_of(child) == line and definition is not None:
                call = next((c for c in child.named_children if c.type == "call"), None)
                return definition, call
    return None


def request_model(function: Node, catalog: Catalog, file: str | None = None) -> str | None:
    params = function.child_by_field_name("parameters")
    for param in params.named_children if params is not None else []:
        if param.type not in ("typed_parameter", "typed_default_parameter"):
            continue
        kind = param.child_by_field_name("type")
        default = param.child_by_field_name("value")
        if kind is None or (default is not None and text(default).startswith("Depends")):
            continue
        typ = analyze(text(kind), catalog, file=file)
        if typ.model is not None and not typ.array:
            return typ.model
    return None


def route_types(tree: Node, line: int, catalog: Catalog, file: str | None = None) -> RouteTypes:
    found = route_function(tree, line)
    if found is None:
        return RouteTypes(None, None)
    function, call = found
    declared = keyword(call, "response_model") if call is not None else None
    annotation = declared or function.child_by_field_name("return_type")
    typ = analyze(text(annotation), catalog, file=file) if annotation is not None else None
    response = typ if typ is not None and typ.model is not None else None
    return RouteTypes(response, request_model(function, catalog, file=file))
