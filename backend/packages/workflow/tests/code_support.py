from pydantic import JsonValue
from runner_support import end_node, wire

from backend.packages.workflow.domain.derive import Derived, derive_ports
from backend.packages.workflow.domain.nodes import (
    FunctionNode,
    FunctionSettings,
    Node,
    StartNode,
    StartSettings,
    Workflow,
)
from backend.packages.workflow.domain.types import NamedType
from backend.packages.workflow.library.code.parse import parse_code
from backend.packages.workflow.library.resolver import LibraryResolver


def code_workflow(
    workflow_id: str, item: str, settings: dict[str, JsonValue], code: str
) -> Workflow:
    parsed = parse_code(code)
    assert parsed.problems == []
    resolver = LibraryResolver(code=lambda item_id, version: code)
    node = FunctionNode(id="code", settings=FunctionSettings(item=item, settings=settings))
    start = StartNode(id="start", settings=StartSettings(inputs=list(parsed.inputs)))
    end = end_node(*(NamedType(name=p.name, type=p.type) for p in parsed.outputs))
    nodes: list[Node] = [start, node, end]
    for each in nodes:
        derived = derive_ports(each, resolver)
        assert isinstance(derived, Derived)
        each.inputs, each.outputs = derived.inputs, derived.outputs
    wires = [wire("start", p.name, "code", p.name) for p in parsed.inputs]
    wires += [wire("code", p.name, "end", p.name) for p in parsed.outputs]
    return Workflow(id=workflow_id, nodes=nodes, wires=wires)
