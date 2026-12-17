from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass
from typing import get_args

from pydantic import JsonValue, TypeAdapter, ValidationError

from backend.packages.workflow.domain.catalogs import Catalogs
from backend.packages.workflow.domain.check.node_rules import check_node
from backend.packages.workflow.domain.check.wire_rules import (
    cycle_problems,
    missing_input_problems,
    multiple_wire_problems,
    name_problems,
    renamed_wire_problems,
    wire_problems,
    wired_and_fixed_problems,
)
from backend.packages.workflow.domain.derive import derive_workflow
from backend.packages.workflow.domain.derived import Derived
from backend.packages.workflow.domain.nodes import (
    SCHEMA_VERSION,
    NodeType,
    StartNode,
    WebhookMethod,
    Workflow,
    WorkflowNode,
)
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.signatures import Resolver, WorkflowRef
from backend.packages.workflow.domain.upgrade import upgrade
from backend.packages.workflow.domain.webhook import hook_path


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
            path = hook_path(workflow.id, node.settings.method)
            owner = taken.get(path)
            if owner is not None:
                msg = f"The webhook path {path} belongs to workflow {owner}."
                field = ("settings", "method", "path")
                found.append(Problem("webhook_conflict", msg, node=node.id, field=field))
    return found


@dataclass(frozen=True)
class CheckResult:
    problems: list[Problem]
    derived: dict[str, Derived]


def check_workflow(
    workflow: Workflow,
    resolver: Resolver,
    taken_hooks: Mapping[str, str] | None = None,
    catalogs: Catalogs | None = None,
) -> CheckResult:
    found = _structure_problems(workflow, resolver)
    found += _hook_problems(workflow, taken_hooks or {})
    derived: dict[str, Derived] = {}
    results = derive_workflow(workflow, resolver)
    for node in workflow.nodes:
        node_found, info = check_node(node, results[node.id], catalogs)
        found += node_found
        if info is not None:
            derived.setdefault(node.id, info)
    problems = [
        *found,
        *name_problems(workflow),
        *renamed_wire_problems(workflow),
        *wire_problems(workflow, derived),
        *multiple_wire_problems(workflow),
        *missing_input_problems(workflow, derived),
        *wired_and_fixed_problems(workflow),
        *cycle_problems(workflow),
    ]
    return CheckResult(problems, derived)


NODE_TYPES: tuple[str, ...] = get_args(NodeType)


def _node_id(data: JsonValue, index: int) -> str | None:
    nodes = data.get("nodes") if isinstance(data, dict) else None
    node = nodes[index] if isinstance(nodes, list) and index < len(nodes) else None
    found = node.get("id") if isinstance(node, dict) else None
    return found if isinstance(found, str) else None


def _located(data: JsonValue, location: tuple[str | int, ...], message: str) -> Problem:
    text = f"{'.'.join(map(str, location))}: {message}"
    if len(location) >= 2 and location[0] == "nodes" and isinstance(location[1], int):
        rest = location[2:]
        if rest and rest[0] in NODE_TYPES:
            rest = rest[1:]
        return Problem(
            "settings_invalid", text, node=_node_id(data, location[1]), field=rest or None
        )
    return Problem("settings_invalid", text, field=location or None)


def _newer_schema(data: JsonValue) -> Problem | None:
    schema = data.get("schema") if isinstance(data, dict) else None
    if isinstance(schema, int) and not isinstance(schema, bool) and schema > SCHEMA_VERSION:
        msg = f"The workflow schema {schema} is newer than schema {SCHEMA_VERSION}."
        return Problem("settings_invalid", msg, field=("schema",))
    return None


def parse_workflow(raw: JsonValue) -> Workflow | list[Problem]:
    newer = _newer_schema(raw)
    if newer is not None:
        return [newer]
    data = upgrade(raw)
    try:
        return TypeAdapter(Workflow).validate_python(data)
    except ValidationError as error:
        return [_located(data, e["loc"], e["msg"]) for e in error.errors()]
