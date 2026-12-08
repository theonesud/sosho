from collections.abc import Callable

from pydantic import JsonValue

from backend.packages.workflow.domain.derive import PLACEHOLDER, placeholder_names
from backend.packages.workflow.domain.kinds import KINDS
from backend.packages.workflow.domain.names import source_name

type Json = dict[str, JsonValue]


def text_of(value: JsonValue) -> str:
    return value if isinstance(value, str) else ""


def settings_of(node: Json) -> Json:
    settings = node.get("settings")
    return settings if isinstance(settings, dict) else {}


def _node_texts(node: Json) -> list[str]:
    settings = settings_of(node)
    texts = [text_of(settings.get(key)) for key in ("system_prompt", "user_prompt", "message")]
    fixed = node.get("fixed")
    if isinstance(fixed, dict):
        texts += [value for value in fixed.values() if isinstance(value, str)]
    return texts


def _used_names(node: Json, ports: list[str]) -> set[str]:
    names = set(ports)
    for text in _node_texts(node):
        names.update(placeholder_names(text))
    fixed = node.get("fixed")
    names.update(fixed if isinstance(fixed, dict) else [])
    fields = settings_of(node).get("fields")
    for field in fields if isinstance(fields, list) else []:
        if isinstance(field, dict) and isinstance(field.get("prefill"), str):
            names.add(text_of(field.get("prefill")))
    return names


def _plan_renames(node: Json, wires: list[Json], moving: Callable[[Json], bool]) -> dict[str, str]:
    olds = [text_of(w.get("to_port")) for w in wires]
    wanted = {
        text_of(w.get("to_port")): source_name(text_of(w.get("from_port")))
        for w in wires
        if moving(w)
    }
    taken = _used_names(node, olds) - set(wanted)
    plan: dict[str, str] = {}
    for old, want in wanted.items():
        name, count = want, 2
        while name in taken:
            name = f"{want}_{count}"
            count += 1
        taken.add(name)
        plan[old] = name
    return plan


def _rewrite(text: str, plan: dict[str, str]) -> str:
    return PLACEHOLDER.sub(lambda m: "{" + plan.get(m.group(1), m.group(1)) + "}", text)


def _rewrite_node(node: Json, plan: dict[str, str]) -> Json:
    found = dict(node)
    settings = dict(settings_of(node))
    for key in ("system_prompt", "user_prompt", "message"):
        if isinstance(settings.get(key), str):
            settings[key] = _rewrite(text_of(settings[key]), plan)
    fields = settings.get("fields")
    if isinstance(fields, list):
        settings["fields"] = [_rewrite_field(f, plan) for f in fields]
    if "settings" in node:
        found["settings"] = settings
    fixed = node.get("fixed")
    if isinstance(fixed, dict):
        found["fixed"] = {
            plan.get(k, k): _rewrite(v, plan) if isinstance(v, str) else v for k, v in fixed.items()
        }
    return found


def _rewrite_field(field: JsonValue, plan: dict[str, str]) -> JsonValue:
    if isinstance(field, dict) and isinstance(field.get("prefill"), str):
        return {**field, "prefill": plan.get(text_of(field["prefill"]), text_of(field["prefill"]))}
    return field


OPEN_TYPES = {str(name) for name, kind in KINDS.items() if kind.open}


def _open_ids(nodes: list[Json]) -> set[str]:
    return {text_of(n.get("id")) for n in nodes if text_of(n.get("type")) in OPEN_TYPES}


def rename_into_open(
    nodes: list[Json], wires: list[Json], moving: Callable[[Json], bool]
) -> tuple[list[Json], list[Json]]:
    open_ids = _open_ids(nodes)
    plans: dict[str, dict[str, str]] = {}
    for node in nodes:
        node_id = text_of(node.get("id"))
        into = [w for w in wires if text_of(w.get("to_node")) == node_id]
        if node_id in open_ids and into:
            plans[node_id] = _plan_renames(node, into, moving)
    new_nodes = [
        _rewrite_node(n, plans[text_of(n.get("id"))]) if text_of(n.get("id")) in plans else n
        for n in nodes
    ]
    new_wires = [_rewrite_wire(w, plans.get(text_of(w.get("to_node")), {}), moving) for w in wires]
    return new_nodes, new_wires


def _rewrite_wire(wire: Json, plan: dict[str, str], moving: Callable[[Json], bool]) -> Json:
    old = text_of(wire.get("to_port"))
    return {**wire, "to_port": plan[old]} if old in plan and moving(wire) else wire
