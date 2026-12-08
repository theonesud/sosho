from pydantic import JsonValue

from backend.packages.workflow.domain.names import source_name
from backend.packages.workflow.domain.rewrite import Json, rename_into_open, settings_of, text_of


def _wired_names(node_id: str, wires: list[Json]) -> set[str]:
    return {text_of(w.get("to_port")) for w in wires if text_of(w.get("to_node")) == node_id}


def _free_name(name: str, taken: set[str]) -> str:
    found, count = name, 2
    while found in taken:
        found = f"{name}_{count}"
        count += 1
    return found


def _questions(fields: list[JsonValue], wired: set[str]) -> tuple[list[Json], dict[str, str]]:
    taken = set(wired)
    kept: list[Json] = []
    renames: dict[str, str] = {}
    for field in fields:
        if not isinstance(field, dict):
            continue
        name, prefill = text_of(field.get("name")), field.get("prefill")
        if isinstance(prefill, str) and prefill in wired:
            renames[name] = prefill
            continue
        new = _free_name(name, taken)
        taken.add(new)
        renames[name] = new
        kept.append(
            {k: v for k, v in field.items() if k not in ("prefill", "name")} | {"name": new}
        )
    return kept, renames


def _upgrade_node(node: Json, wires: list[Json]) -> tuple[Json, dict[str, str]]:
    settings = settings_of(node)
    fields = settings.get("fields")
    questions, renames = _questions(
        fields if isinstance(fields, list) else [],
        _wired_names(text_of(node.get("id")), wires),
    )
    kept = {k: v for k, v in settings.items() if k not in ("fields", "allow_reject")}
    kept["questions"] = list(questions)
    return {**node, "settings": kept}, renames


def _rename_wire(wire: Json, renames: dict[str, dict[str, str]]) -> Json:
    plan = renames.get(text_of(wire.get("from_node")))
    if plan is None:
        return wire
    head, dot, rest = text_of(wire.get("from_port")).partition(".")
    return {**wire, "from_port": plan.get(head, head) + dot + rest}


def _renamed(wire: Json) -> bool:
    return text_of(wire.get("to_port")) != source_name(text_of(wire.get("from_port")))


def to_schema_5(data: Json) -> Json:
    found: Json = {**data, "schema": 5}
    nodes, wires = data.get("nodes"), data.get("wires")
    if not isinstance(nodes, list) or not isinstance(wires, list):
        return found
    plain_wires = [w for w in wires if isinstance(w, dict)]
    renames: dict[str, dict[str, str]] = {}
    new_nodes: list[JsonValue] = []
    for node in nodes:
        if isinstance(node, dict) and node.get("type") == "human":
            upgraded, plan = _upgrade_node(node, plain_wires)
            renames[text_of(node.get("id"))] = plan
            new_nodes.append(upgraded)
        else:
            new_nodes.append(node)
    moved = [_rename_wire(w, renames) if isinstance(w, dict) else w for w in wires]
    plain_nodes = [n for n in new_nodes if isinstance(n, dict)]
    moved_wires = [w for w in moved if isinstance(w, dict)]
    if len(plain_nodes) != len(new_nodes) or len(moved_wires) != len(moved):
        return {**found, "nodes": new_nodes, "wires": moved}
    final_nodes, final_wires = rename_into_open(plain_nodes, moved_wires, _renamed)
    return {**found, "nodes": list(final_nodes), "wires": list(final_wires)}
