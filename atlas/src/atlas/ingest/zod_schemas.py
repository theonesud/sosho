from dataclasses import dataclass, field, replace

from tree_sitter import Node

from atlas.ingest.parse import line_of, text, walk

ZOD_ROOTS = ("z", "zod")
KINDS = {
    "string": "string",
    "email": "string",
    "uuid": "string",
    "url": "string",
    "date": "string",
    "number": "number",
    "int": "number",
    "float": "number",
    "bigint": "number",
    "boolean": "boolean",
    "array": "array",
    "tuple": "array",
    "set": "array",
    "enum": "enum",
    "nativeEnum": "enum",
    "literal": "enum",
    "record": "object",
    "map": "object",
}
OBJECTS = ("object", "strictObject", "looseObject")
OPTIONAL_METHODS = ("optional", "default", "catch", "prefault")
UNKNOWN_METHODS = ("transform", "pipe", "overwrite")
MAX_DEPTH = 12


@dataclass(frozen=True)
class ZField:
    name: str
    schema: "Schema"
    optional: bool
    file: str
    line: int


@dataclass(frozen=True)
class Schema:
    kind: str
    name: str | None = None
    fields: dict[str, ZField] = field(default_factory=dict[str, ZField])
    strict: bool = False
    item: "Schema | None" = None
    optional: bool = False
    nullable: bool = False
    file: str = ""
    line: int = 0


UNKNOWN = Schema("unknown")


@dataclass(frozen=True)
class Ctx:
    file: str
    defs: "Defs"
    depth: int = 0

    def deeper(self) -> "Ctx":
        return replace(self, depth=self.depth + 1)


@dataclass
class Defs:
    local: dict[tuple[str, str], Node] = field(default_factory=dict[tuple[str, str], Node])
    shared: dict[str, tuple[str, Node]] = field(default_factory=dict[str, tuple[str, Node]])
    built: dict[tuple[str, str], Schema] = field(default_factory=dict[tuple[str, str], Schema])
    active: set[tuple[str, str]] = field(default_factory=set[tuple[str, str]])

    def add(self, file: str, root: Node) -> None:
        for node in walk(root):
            name, value = node.child_by_field_name("name"), node.child_by_field_name("value")
            if node.type != "variable_declarator" or name is None or value is None:
                continue
            if name.type == "identifier":
                self.local[(file, text(name))] = value
                self.shared.setdefault(text(name), (file, value))


def reference(name: str, ctx: Ctx) -> Schema:
    defs = ctx.defs
    key = (ctx.file, name) if (ctx.file, name) in defs.local else None
    if key is None and name in defs.shared:
        key = (defs.shared[name][0], name)
    if key is None or key in defs.active or ctx.depth > MAX_DEPTH:
        return UNKNOWN
    if key not in defs.built:
        defs.active.add(key)
        node = defs.local[key]
        built = schema_of(node, Ctx(key[0], defs, ctx.depth + 1))
        defs.active.discard(key)
        defs.built[key] = replace(built, name=name, file=key[0], line=line_of(node))
    return defs.built[key]


def schema_of(node: Node, ctx: Ctx) -> Schema:
    if node.type == "identifier":
        return reference(text(node), ctx)
    if node.type in ("parenthesized_expression", "as_expression", "satisfies_expression"):
        inner = node.named_children[0] if node.named_children else None
        return schema_of(inner, ctx) if inner is not None else UNKNOWN
    if node.type == "call_expression":
        return call_schema(node, ctx)
    return UNKNOWN


def call_schema(node: Node, ctx: Ctx) -> Schema:
    func, args = node.child_by_field_name("function"), node.child_by_field_name("arguments")
    arguments = args.named_children if args is not None else []
    owner = func.child_by_field_name("object") if func is not None else None
    if func is None or func.type != "member_expression" or owner is None:
        return UNKNOWN
    prop = text(func.child_by_field_name("property"))
    namespace = owner.type in ("identifier", "member_expression")
    if namespace and (text(owner) in ZOD_ROOTS or text(owner).startswith("z.")):
        return constructor(prop, arguments, ctx)
    return method(schema_of(owner, ctx), prop, arguments, ctx)


def key_name(key: Node) -> str:
    if key.type == "string":
        return "".join(text(c) for c in key.named_children)
    return text(key)


def object_fields(obj: Node, ctx: Ctx) -> dict[str, ZField]:
    found: dict[str, ZField] = {}
    inner = ctx.deeper()
    for child in obj.named_children:
        if child.type == "pair":
            key, value = child.child_by_field_name("key"), child.child_by_field_name("value")
            if key is None or value is None:
                continue
            schema = schema_of(value, inner)
            name = key_name(key)
            found[name] = ZField(name, schema, schema.optional, ctx.file, line_of(child))
        elif child.type == "shorthand_property_identifier":
            schema = reference(text(child), inner)
            found[text(child)] = ZField(
                text(child), schema, schema.optional, ctx.file, line_of(child)
            )
        elif child.type == "spread_element" and child.named_children:
            target = child.named_children[0]
            owner = target.child_by_field_name("object")
            if target.type == "member_expression" and text(target).endswith(".shape"):
                found.update(schema_of(owner, inner).fields if owner is not None else {})
    return found


def union_of(members: list[Schema]) -> Schema:
    kinds = {m.kind for m in members}
    if len(kinds) == 1 and kinds not in ({"object"}, {"unknown"}):
        return Schema(kinds.pop())
    return UNKNOWN


def constructor(name: str, args: list[Node], ctx: Ctx) -> Schema:
    first = args[0] if args else None
    inner = ctx.deeper()
    if name in OBJECTS and first is not None and first.type == "object":
        return Schema(
            "object",
            fields=object_fields(first, ctx),
            strict=name == "strictObject",
            file=ctx.file,
            line=line_of(first),
        )
    if name == "array" and first is not None:
        return Schema("array", item=schema_of(first, inner))
    if name in ("union", "xor") and first is not None and first.type == "array":
        return union_of([schema_of(m, inner) for m in first.named_children])
    if name == "optional" and first is not None:
        return replace(schema_of(first, inner), optional=True)
    if name == "nullable" and first is not None:
        return replace(schema_of(first, inner), nullable=True)
    return Schema(KINDS.get(name, "unknown"))


def object_keys(arg: Node | None) -> set[str]:
    if arg is None or arg.type != "object":
        return set()
    return {text(c.child_by_field_name("key")) for c in arg.named_children if c.type == "pair"}


def flag_method(base: Schema, name: str) -> Schema | None:
    if name == "nullable":
        return replace(base, nullable=True)
    if name == "nullish":
        return replace(base, optional=True, nullable=True)
    return replace(base, optional=True) if name in OPTIONAL_METHODS else None


def object_method(base: Schema, name: str, args: list[Node], ctx: Ctx) -> Schema | None:
    first = args[0] if args else None
    if name in ("extend", "safeExtend") and first is not None and first.type == "object":
        return replace(base, kind="object", fields={**base.fields, **object_fields(first, ctx)})
    if name == "merge" and first is not None:
        other = schema_of(first, ctx.deeper())
        return replace(base, kind="object", fields={**base.fields, **other.fields})
    if name in ("partial", "required"):
        fields = {k: replace(f, optional=name == "partial") for k, f in base.fields.items()}
        return replace(base, fields=fields)
    if name in ("pick", "omit"):
        keys = object_keys(first)
        return replace(
            base, fields={k: f for k, f in base.fields.items() if (k in keys) == (name == "pick")}
        )
    return None


def shape_method(base: Schema, name: str) -> Schema | None:
    if name in ("strict", "passthrough", "loose", "strip"):
        return replace(base, strict=name == "strict")
    if name == "array":
        return Schema("array", item=base)
    return replace(UNKNOWN, optional=base.optional) if name in UNKNOWN_METHODS else None


def method(base: Schema, name: str, args: list[Node], ctx: Ctx) -> Schema:
    for found in (
        flag_method(base, name),
        object_method(base, name, args, ctx),
        shape_method(base, name),
    ):
        if found is not None:
            return found
    return base
