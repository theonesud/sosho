from dataclasses import dataclass, field
from typing import Protocol

from pydantic import JsonValue

from backend.packages.workflow.domain.nodes import EndNode, StartNode, Workflow, WorkflowNode
from backend.packages.workflow.domain.ports import Port


@dataclass(frozen=True)
class WorkflowRef:
    workflow_id: str
    version: int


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
        self, item_id: str, settings: dict[str, JsonValue]
    ) -> FunctionSignature | None: ...

    def workflow(self, workflow_id: str, version: int) -> WorkflowSignature | None: ...


def workflow_signature(workflow: Workflow) -> WorkflowSignature:
    inputs: list[Port] = []
    outputs: list[Port] = []
    children: list[WorkflowRef] = []
    for node in workflow.nodes:
        if isinstance(node, StartNode):
            inputs = list(node.settings.inputs)
        elif isinstance(node, EndNode):
            outputs = [Port(name=o.name, type=o.type) for o in node.settings.outputs]
        elif isinstance(node, WorkflowNode):
            children.append(WorkflowRef(node.settings.workflow_id, node.settings.version))
    return WorkflowSignature(inputs, outputs, children)
