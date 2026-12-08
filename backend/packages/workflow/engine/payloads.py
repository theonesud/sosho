from pydantic import BaseModel, JsonValue, field_validator

from backend.packages.workflow.domain.nodes import Node, NodeBase, Workflow
from backend.packages.workflow.domain.upgrade import upgrade_node, upgrade_runtime


def _old_node(value: JsonValue | Node) -> JsonValue | Node:
    return value if isinstance(value, NodeBase) else upgrade_node(value, keep_ports=True)


class RunPayload(BaseModel):
    workflow: Workflow
    version: int
    inputs: dict[str, JsonValue]
    parent_run_id: str | None = None
    parent_node_id: str | None = None

    @field_validator("workflow", mode="before")
    @classmethod
    def _upgraded(cls, value: JsonValue | Workflow) -> JsonValue | Workflow:
        return value if isinstance(value, Workflow) else upgrade_runtime(value)


class NodePayload(BaseModel):
    parent_id: str
    run_id: str
    node: Node
    values: dict[str, JsonValue]
    attempt: int

    @field_validator("node", mode="before")
    @classmethod
    def _upgraded(cls, value: JsonValue | Node) -> JsonValue | Node:
        return _old_node(value)


class RerunPayload(BaseModel):
    run_id: str
    node: Node
    inputs: dict[str, JsonValue]
    attempt: int

    @field_validator("node", mode="before")
    @classmethod
    def _upgraded(cls, value: JsonValue | Node) -> JsonValue | Node:
        return _old_node(value)
