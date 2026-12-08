from collections.abc import Callable

from pydantic import JsonValue

from backend.packages.workflow.domain.check import parse_workflow
from backend.packages.workflow.domain.load import stored_form
from backend.packages.workflow.domain.names import data_name, node_data_name
from backend.packages.workflow.domain.nodes import AgentNode, Workflow
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.rewrite import Json, rename_into_open, text_of


def _document(workflow: Workflow) -> Json:
    document = stored_form(workflow)
    if not isinstance(document, dict):
        raise TypeError("a stored workflow is a JSON object")
    return document


def _items(document: Json, key: str) -> list[Json]:
    items = document.get(key)
    return [item for item in items if isinstance(item, dict)] if isinstance(items, list) else []


def _retitled(nodes: list[Json], node_id: str, title: str) -> list[Json]:
    return [{**n, "title": title} if text_of(n.get("id")) == node_id else n for n in nodes]


def _follow(wire: Json, node_id: str, old: str, new: str) -> Json:
    port = text_of(wire.get("from_port"))
    if text_of(wire.get("from_node")) != node_id or not (port == old or port.startswith(f"{old}.")):
        return wire
    return {**wire, "from_port": new + port[len(old) :]}


def _from_old(node_id: str, old: str) -> Callable[[Json], bool]:
    def moving(wire: Json) -> bool:
        return text_of(wire.get("from_node")) == node_id and wire.get("to_port") == old

    return moving


def rename_node(workflow: Workflow, node_id: str, title: str) -> Workflow | Problem:
    node = next((n for n in workflow.nodes if n.id == node_id), None)
    if node is None:
        return Problem("settings_invalid", "The node does not exist.", node=node_id)
    old, new = node_data_name(node), data_name(title, node.type)
    if new != old and any(n.id != node_id and node_data_name(n) == new for n in workflow.nodes):
        msg = f"Another node has the name {new}. Give each node its own name."
        return Problem("duplicate_name", msg, node=node_id, field=("title",))
    document = _document(workflow)
    nodes = _retitled(_items(document, "nodes"), node_id, title)
    wires = _items(document, "wires")
    single = isinstance(node, AgentNode) and not node.settings.output_fields
    if single and new != old:
        wires = [_follow(w, node_id, old, new) for w in wires]
        nodes, wires = rename_into_open(nodes, wires, _from_old(node_id, old))
    renamed: dict[str, JsonValue] = {**document, "nodes": list(nodes), "wires": list(wires)}
    parsed = parse_workflow(renamed)
    return parsed if isinstance(parsed, Workflow) else parsed[0]
