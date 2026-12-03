from collections import Counter
from collections.abc import Mapping

from pydantic import JsonValue, TypeAdapter, ValidationError

from sosho_flow.check_nodes import check_node
from sosho_flow.check_wires import (
    cycle_problems,
    missing_input_problems,
    multiple_wire_problems,
    wire_problems,
    wired_and_fixed_problems,
)
from sosho_flow.derive import Derived
from sosho_flow.model import StartNode, Workflow, WorkflowNode
from sosho_flow.problems import Problem
from sosho_flow.resolver import Resolver, WorkflowRef
from sosho_flow.settings import WebhookMethod


def _contains(workflow_id: str, start: WorkflowRef, resolver: Resolver) -> bool:
    seen: set[WorkflowRef] = set()
    stack = [start]
    while stack:
        ref = stack.pop()
        if ref.workflow_id == workflow_id:
            return True
        if ref in seen:
            continue
        seen.add(ref)
        signature = resolver.workflow(ref.workflow_id, ref.version)
        stack.extend(signature.children if signature else [])
    return False


def _structure_problems(workflow: Workflow, resolver: Resolver) -> list[Problem]:
    found: list[Problem] = []
    kinds = Counter(node.type for node in workflow.nodes)
    if kinds["start"] != 1:
        found.append(Problem("start_count", "A workflow needs exactly one Start node."))
    if kinds["end"] > 1:
        found.append(Problem("end_count", "A workflow can have at most one End node."))
    for node_id, count in Counter(node.id for node in workflow.nodes).items():
        if count > 1:
            found.append(Problem("duplicate_node", "Two nodes share this id.", node=node_id))
    for node in workflow.nodes:
        if isinstance(node, WorkflowNode):
            ref = WorkflowRef(node.settings.workflow_id, node.settings.version)
            if _contains(workflow.id, ref, resolver):
                msg = "A workflow cannot contain itself, directly or through other workflows."
                found.append(Problem("workflow_cycle", msg, node=node.id))
    return found


def _hook_problems(workflow: Workflow, taken: Mapping[str, str]) -> list[Problem]:
    found: list[Problem] = []
    for node in workflow.nodes:
        if isinstance(node, StartNode) and isinstance(node.settings.method, WebhookMethod):
            owner = taken.get(node.settings.method.path)
            if owner is not None:
                msg = f"The webhook path {node.settings.method.path} belongs to workflow {owner}."
                found.append(Problem("webhook_conflict", msg, node=node.id))
    return found


def check_workflow(
    workflow: Workflow, resolver: Resolver, taken_hooks: Mapping[str, str] | None = None
) -> list[Problem]:
    found = _structure_problems(workflow, resolver)
    found += _hook_problems(workflow, taken_hooks or {})
    derived: dict[str, Derived] = {}
    for node in workflow.nodes:
        node_found, info = check_node(node, resolver)
        found += node_found
        if info is not None:
            derived.setdefault(node.id, info)
    return [
        *found,
        *wire_problems(workflow, derived),
        *multiple_wire_problems(workflow),
        *missing_input_problems(workflow, derived),
        *wired_and_fixed_problems(workflow),
        *cycle_problems(workflow),
    ]


def parse_workflow(data: JsonValue) -> Workflow | list[Problem]:
    try:
        return TypeAdapter(Workflow).validate_python(data)
    except ValidationError as error:
        return [
            Problem("settings_invalid", f"{'.'.join(map(str, e['loc']))}: {e['msg']}")
            for e in error.errors()
        ]
