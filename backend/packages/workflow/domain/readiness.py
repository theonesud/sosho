from collections.abc import Mapping

from pydantic import JsonValue

from backend.packages.workflow.domain.nodes import Node, Workflow
from backend.packages.workflow.domain.template import render_fixed_values
from backend.packages.workflow.domain.types import TextType

DONE = "done"


def field_value(outputs: Mapping[str, JsonValue], path: str) -> JsonValue | None:
    head, *rest = path.split(".")
    current: JsonValue | None = outputs.get(head)
    for name in rest:
        if not isinstance(current, dict):
            return None
        current = current.get(name)
    return current


def bind_inputs(
    workflow: Workflow, node: Node, produced: Mapping[str, Mapping[str, JsonValue]]
) -> dict[str, JsonValue]:
    wires = {wire.to_port: wire for wire in workflow.wires if wire.to_node == node.id}
    values: dict[str, JsonValue] = {}
    templated: set[str] = set()
    for port in node.inputs:
        wire = wires.get(port.name)
        found: JsonValue | None
        if wire is not None:
            found = field_value(produced.get(wire.from_node, {}), wire.from_port)
        elif port.name in node.fixed:
            found = node.fixed[port.name]
            if isinstance(port.type, TextType) and isinstance(found, str):
                templated.add(port.name)
        else:
            found = port.default
        if found is not None:
            values[port.name] = found
    return render_fixed_values(values, templated)


def _sources(workflow: Workflow, node_id: str) -> list[str]:
    return [wire.from_node for wire in workflow.wires if wire.to_node == node_id]


def blocked_nodes(workflow: Workflow, statuses: Mapping[str, str]) -> list[tuple[str, str]]:
    found: list[tuple[str, str]] = []
    for node in workflow.nodes:
        if node.id in statuses:
            continue
        cause = next(
            (
                s
                for s in _sources(workflow, node.id)
                if statuses.get(s) in ("failed", "not_run", "stopped")
            ),
            None,
        )
        if cause is not None:
            found.append((node.id, cause))
    return found


def ready_nodes(workflow: Workflow, statuses: Mapping[str, str]) -> list[Node]:
    return [
        node
        for node in workflow.nodes
        if node.id not in statuses
        and all(statuses.get(s) == DONE for s in _sources(workflow, node.id))
    ]
