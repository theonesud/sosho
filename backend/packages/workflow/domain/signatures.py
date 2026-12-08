from collections.abc import Collection, Mapping
from dataclasses import dataclass, field
from typing import Protocol

from pydantic import JsonValue

from backend.packages.workflow.domain.derived import Derived
from backend.packages.workflow.domain.nodes import EndNode, StartNode, Workflow, WorkflowNode
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.types import ValueType


@dataclass(frozen=True)
class WorkflowRef:
    workflow_id: str
    version: int | None


@dataclass(frozen=True)
class FunctionSignature:
    inputs: list[Port]
    outputs: list[Port]
    problems: list[str] = field(default_factory=list[str])


@dataclass(frozen=True)
class WorkflowSignature:
    inputs: list[Port]
    outputs: list[Port]
    children: list[WorkflowRef] = field(default_factory=list[WorkflowRef])


class Resolver(Protocol):
    def function(
        self,
        item_id: str,
        settings: dict[str, JsonValue],
        wired: Mapping[str, ValueType] | None = None,
        typed: Collection[str] = (),
    ) -> FunctionSignature | None: ...

    def workflow(self, workflow_id: str, version: int | None) -> WorkflowSignature | None: ...


def workflow_signature(workflow: Workflow, derived: Mapping[str, Derived]) -> WorkflowSignature:
    inputs: list[Port] = []
    outputs: list[Port] = []
    children: list[WorkflowRef] = []
    for node in workflow.nodes:
        if isinstance(node, StartNode):
            inputs = list(node.settings.inputs)
        elif isinstance(node, EndNode):
            found = derived.get(node.id)
            outputs = list(found.outputs) if found else []
        elif isinstance(node, WorkflowNode):
            children.append(WorkflowRef(node.settings.workflow_id, node.settings.version))
    return WorkflowSignature(inputs, outputs, children)
