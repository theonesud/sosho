from dataclasses import dataclass, field
from pathlib import Path

import duckdb
from tree_sitter import Node

from atlas.config import Config
from atlas.ingest.files import insert_many, walk_files
from atlas.ingest.parse import line_of, parse, text, walk
from atlas.ingest.paths import join, normalize

METHODS = ("get", "post", "put", "patch", "delete")
ROUTE_DECORATORS = (*METHODS, "api_route", "websocket")
ROUTER_FACTORIES = ("APIRouter", "FastAPI")
Ref = tuple[str, ...]
RouterId = tuple[str, str]


@dataclass
class Module:
    name: str
    file: str
    routers: dict[str, str] = field(default_factory=dict[str, str])
    routes: list[tuple[str, str, str, int]] = field(default_factory=list[tuple[str, str, str, int]])
    includes: list[tuple[str, Ref, str]] = field(default_factory=list[tuple[str, Ref, str]])
    imports: dict[str, tuple[str, str | None]] = field(
        default_factory=dict[str, tuple[str, str | None]]
    )


def string_value(node: Node | None) -> str | None:
    if node is None or node.type != "string":
        return None
    if any(child.type == "interpolation" for child in node.children):
        return None
    return "".join(text(child) for child in node.children if child.type == "string_content")


def module_name(rel: str) -> str:
    parts = rel.removesuffix(".py").split("/")
    if parts[-1] == "__init__":
        parts = parts[:-1]
    return ".".join(parts)


def keyword(call: Node, name: str) -> Node | None:
    args = call.child_by_field_name("arguments")
    if args is None:
        return None
    for arg in args.named_children:
        if arg.type == "keyword_argument" and text(arg.child_by_field_name("name")) == name:
            return arg.child_by_field_name("value")
    return None


def positional(call: Node) -> list[Node]:
    args = call.child_by_field_name("arguments")
    if args is None:
        return []
    return [a for a in args.named_children if a.type not in ("keyword_argument", "comment")]


def ref_of(node: Node) -> Ref | None:
    if node.type == "identifier":
        return (text(node),)
    if node.type == "attribute":
        obj = node.child_by_field_name("object")
        attr = text(node.child_by_field_name("attribute"))
        if obj is not None:
            head = ref_of(obj)
            if head is not None:
                return (*head, attr)
    return None


def collect_imports(module: Module, node: Node) -> None:
    if node.type == "import_statement":
        for name in node.children_by_field_name("name"):
            if name.type == "aliased_import":
                target = text(name.child_by_field_name("name"))
                alias = text(name.child_by_field_name("alias"))
                module.imports[alias] = (target, None)
            else:
                target = text(name)
                module.imports[target] = (target, None)
        return
    source = node.child_by_field_name("module_name")
    base = text(source)
    if source is not None and source.type == "relative_import":
        dots = len(text(source)) - len(text(source).lstrip("."))
        pkg = module.name.split(".")
        if not module.file.endswith("__init__.py"):
            pkg = pkg[:-1]
        pkg = pkg[: len(pkg) - (dots - 1)] if dots > 1 else pkg
        base = ".".join([*pkg, text(source).lstrip(".")]).strip(".")
    for name in node.children_by_field_name("name"):
        target = name
        alias = text(name)
        if name.type == "aliased_import":
            target = name.child_by_field_name("name") or name
            alias = text(name.child_by_field_name("alias"))
        module.imports[alias] = (base, text(target))


def route_methods(call: Node) -> list[str]:
    node = keyword(call, "methods")
    if node is None or node.type not in ("list", "tuple", "set"):
        return ["GET"]
    found = [s.upper() for item in node.named_children if (s := string_value(item))]
    return found or ["GET"]


def scan_routing(module: Module, root: Node) -> None:
    loops: dict[str, list[Ref]] = {}

    def visit(node: Node) -> None:
        if node.type in ("import_statement", "import_from_statement"):
            collect_imports(module, node)
            return
        if node.type == "for_statement":
            left, right = node.child_by_field_name("left"), node.child_by_field_name("right")
            key = text(left) if left is not None else ""
            prev = loops.get(key)
            if left is not None and right is not None and right.type in ("tuple", "list"):
                refs = [ref_of(item) for item in right.named_children]
                loops[key] = [r for r in refs if r is not None]
            for child in node.children:
                visit(child)
            if prev is None:
                loops.pop(key, None)
            else:
                loops[key] = prev
            return
        if node.type == "assignment":
            call = node.child_by_field_name("right")
            left = node.child_by_field_name("left")
            factory = text(call.child_by_field_name("function")) if call is not None else ""
            if call is not None and left is not None and factory in ROUTER_FACTORIES:
                module.routers[text(left)] = string_value(keyword(call, "prefix")) or ""
        elif node.type == "decorator":
            scan_decorator(module, node)
        elif node.type == "call":
            scan_include(module, node, loops)
            scan_add_api_route(module, node)
        for child in node.children:
            visit(child)

    visit(root)


def scan_decorator(module: Module, node: Node) -> None:
    call = next((c for c in node.named_children if c.type == "call"), None)
    func = call.child_by_field_name("function") if call is not None else None
    if call is None or func is None or func.type != "attribute":
        return
    obj, method = func.child_by_field_name("object"), text(func.child_by_field_name("attribute"))
    args = positional(call)
    if obj is None or obj.type != "identifier" or method not in ROUTE_DECORATORS or not args:
        return
    path = string_value(args[0])
    if path is None:
        return
    if method == "websocket":
        module.routes.append((text(obj), "WS", path, line_of(node)))
    elif method == "api_route":
        for verb in route_methods(call):
            module.routes.append((text(obj), verb, path, line_of(node)))
    else:
        module.routes.append((text(obj), method.upper(), path, line_of(node)))


def scan_add_api_route(module: Module, node: Node) -> None:
    func = node.child_by_field_name("function")
    if func is None or func.type != "attribute":
        return
    if text(func.child_by_field_name("attribute")) != "add_api_route":
        return
    obj, args = func.child_by_field_name("object"), positional(node)
    if obj is None or obj.type != "identifier" or not args:
        return
    path = string_value(args[0])
    if path is not None:
        for verb in route_methods(node):
            module.routes.append((text(obj), verb, path, line_of(node)))


def scan_include(module: Module, node: Node, loops: dict[str, list[Ref]]) -> None:
    func = node.child_by_field_name("function")
    if func is None or func.type != "attribute":
        return
    if text(func.child_by_field_name("attribute")) != "include_router":
        return
    parent, args = func.child_by_field_name("object"), positional(node)
    if parent is None or parent.type != "identifier" or not args:
        return
    prefix = string_value(keyword(node, "prefix")) or ""
    ref = ref_of(args[0])
    if ref is None:
        return
    targets = loops.get(ref[0], [ref]) if len(ref) == 1 else [ref]
    for target in targets:
        module.includes.append((text(parent), target, prefix))


def resolve(modules: dict[str, Module], module: Module, ref: Ref) -> RouterId | None:
    if len(ref) == 1:
        if ref[0] in module.routers:
            return (module.name, ref[0])
        imported = module.imports.get(ref[0])
        if imported is not None and imported[1] is not None:
            return (imported[0], imported[1])
        return None
    mod_ref = ".".join(ref[:-1])
    imported = module.imports.get(mod_ref) or module.imports.get(ref[0])
    if imported is None:
        return None
    base, member = imported
    target = base if member is None else f"{base}.{member}"
    if target not in modules and mod_ref in modules:
        target = mod_ref
    return (target, ref[-1]) if target in modules else None


def mounted_paths(modules: dict[str, Module]) -> list[tuple[Module, str, str, int]]:
    parents: dict[RouterId, list[tuple[RouterId, str]]] = {}
    for module in modules.values():
        for parent, ref, prefix in module.includes:
            child = resolve(modules, module, ref)
            if child is not None and parent in module.routers:
                parents.setdefault(child, []).append(((module.name, parent), prefix))

    def prefixes(router: RouterId, seen: frozenset[RouterId]) -> list[str]:
        own = modules[router[0]].routers[router[1]]
        mounts = [m for m in parents.get(router, []) if m[0] not in seen]
        if not mounts:
            return [own]
        found: list[str] = []
        for parent, via in mounts:
            found.extend(join(up, via, own) for up in prefixes(parent, seen | {router}))
        return found

    result: list[tuple[Module, str, str, int]] = []
    for module in modules.values():
        for router, method, path, line in module.routes:
            if router not in module.routers:
                continue
            result.extend(
                (module, method, join(prefix, path), line)
                for prefix in prefixes((module.name, router), frozenset())
            )
    return result


def has_os_getenv(root: Node) -> bool:
    for node in walk(root):
        if node.type != "import_from_statement":
            continue
        if text(node.child_by_field_name("module_name")) == "os":
            names = [text(n) for n in node.children_by_field_name("name")]
            if "getenv" in names:
                return True
    return False


def env_reads(root: Node) -> list[tuple[str, int]]:
    bare_getenv = has_os_getenv(root)
    funcs = ("os.getenv", "os.environ.get", "os.environ.pop")
    found: list[tuple[str, int]] = []
    for node in walk(root):
        name: str | None = None
        if node.type == "call":
            func = text(node.child_by_field_name("function"))
            args = positional(node)
            if (func in funcs or (bare_getenv and func == "getenv")) and args:
                name = string_value(args[0])
        elif node.type == "subscript" and text(node.child_by_field_name("value")) == "os.environ":
            name = string_value(node.child_by_field_name("subscript"))
        if name:
            found.append((name, line_of(node)))
    return found


def class_prefix(body: Node) -> str:
    for stmt in body.named_children:
        node = stmt.named_children[0] if stmt.type == "expression_statement" else stmt
        if node.type != "assignment" or text(node.child_by_field_name("left")) != "model_config":
            continue
        value = node.child_by_field_name("right")
        if value is None:
            continue
        if value.type == "call":
            return string_value(keyword(value, "env_prefix")) or ""
        for pair in value.named_children:
            if (
                pair.type == "pair"
                and string_value(pair.child_by_field_name("key")) == "env_prefix"
            ):
                return string_value(pair.child_by_field_name("value")) or ""
    return ""


def alias_names(value: Node | None) -> list[str]:
    if value is None or value.type != "call":
        return []
    names: list[str] = []
    for key in ("validation_alias", "alias"):
        node = keyword(value, key)
        if node is not None:
            names.extend(s for n in walk(node) if (s := string_value(n)))
    return names


def settings_classes(trees: dict[str, Node]) -> set[str]:
    bases_of: dict[str, set[str]] = {}
    for tree in trees.values():
        for node in walk(tree):
            if node.type != "class_definition":
                continue
            bases = node.child_by_field_name("superclasses")
            if bases is None:
                continue
            name = text(node.child_by_field_name("name"))
            bases_of.setdefault(name, set()).update(
                text(b).rsplit(".", 1)[-1] for b in bases.named_children
            )
    known = {"BaseSettings"}
    changed = True
    while changed:
        changed = False
        for name, bases in bases_of.items():
            if name not in known and (bases & known):
                known.add(name)
                changed = True
    return known


def settings_fields(root: Node, known: set[str]) -> list[tuple[str, int]]:
    found: list[tuple[str, int]] = []
    for node in walk(root):
        if node.type != "class_definition":
            continue
        bases = node.child_by_field_name("superclasses")
        body = node.child_by_field_name("body")
        if bases is None or body is None:
            continue
        if not any(text(b).rsplit(".", 1)[-1] in known for b in bases.named_children):
            continue
        prefix = class_prefix(body)
        for stmt in body.named_children:
            field_node = stmt.named_children[0] if stmt.type == "expression_statement" else stmt
            if field_node.type != "assignment" or field_node.child_by_field_name("type") is None:
                continue
            name = text(field_node.child_by_field_name("left"))
            if name.startswith("_") or name == "model_config":
                continue
            if "ClassVar" in text(field_node.child_by_field_name("type")):
                continue
            names = alias_names(field_node.child_by_field_name("right")) or [
                (prefix + name).upper()
            ]
            found.extend((alias, line_of(field_node)) for alias in names)
    return found


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    modules: dict[str, Module] = {}
    trees: dict[str, Node] = {}
    env: list[tuple[str, str, str, int]] = []
    for rel in walk_files(root, config):
        if not rel.endswith(".py"):
            continue
        tree = parse("python", (root / rel).read_bytes())
        trees[rel] = tree
        module = Module(module_name(rel), rel)
        scan_routing(module, tree)
        modules[module.name] = module
        env.extend((name, "read_py", rel, line) for name, line in env_reads(tree))
    known = settings_classes(trees)
    for rel, tree in trees.items():
        env.extend((name, "read_py", rel, line) for name, line in settings_fields(tree, known))
    edges = [
        ("backend", method, path, normalize(path), module.file, line)
        for module, method, path, line in mounted_paths(modules)
    ]
    insert_many(con, "INSERT INTO api_edges VALUES (?, ?, ?, ?, ?, ?)", edges)
    insert_many(con, "INSERT INTO env_vars VALUES (?, ?, ?, ?)", env)
    return len(edges) + len(env)
