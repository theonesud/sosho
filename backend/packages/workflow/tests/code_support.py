from pydantic import JsonValue
from runner_support import build, end_node, wire

from backend.packages.workflow.domain.nodes import (
    FunctionNode,
    FunctionSettings,
    Node,
    StartNode,
    StartSettings,
    Workflow,
)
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
    nodes: list[Node] = [start, node, end_node()]
    wires = [wire("start", p.name, "code", p.name) for p in parsed.inputs]
    wires += [wire("code", p.name, "end", p.name) for p in parsed.outputs]
    return build(workflow_id, nodes, wires, resolver)
