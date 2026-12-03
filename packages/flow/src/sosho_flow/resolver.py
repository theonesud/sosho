from dataclasses import dataclass, field
from typing import Protocol

from pydantic import JsonValue

from sosho_flow.model import EndNode, StartNode, Workflow, WorkflowNode
from sosho_flow.settings import Port


@dataclass(frozen=True)
class WorkflowRef:
    workflow_id: str
    version: int


@dataclass(frozen=True)
class FunctionSignature:
    inputs: list[Port]
    outputs: list[Port]
    problems: list[str] = field(default_factory=list[str])
    template_settings: list[str] = field(default_factory=list[str])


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


@dataclass
class InMemoryResolver:
    functions: dict[str, FunctionSignature] = field(default_factory=dict[str, FunctionSignature])
    workflows: dict[tuple[str, int], WorkflowSignature] = field(
        default_factory=dict[tuple[str, int], WorkflowSignature]
    )

    def function(self, item_id: str, settings: dict[str, JsonValue]) -> FunctionSignature | None:
        del settings
        return self.functions.get(item_id)

    def workflow(self, workflow_id: str, version: int) -> WorkflowSignature | None:
        return self.workflows.get((workflow_id, version))

    def add_workflow(self, workflow: Workflow, version: int) -> None:
        self.workflows[(workflow.id, version)] = workflow_signature(workflow)
