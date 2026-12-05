from pydantic import BaseModel, JsonValue

from backend.packages.workflow.domain.nodes import Node, Workflow


class RunPayload(BaseModel):
    workflow: Workflow
    version: int
    inputs: dict[str, JsonValue]
    parent_run_id: str | None = None
    parent_node_id: str | None = None


class NodePayload(BaseModel):
    parent_id: str
    run_id: str
    node: Node
    values: dict[str, JsonValue]
    attempt: int


class RerunPayload(BaseModel):
    run_id: str
    node: Node
    inputs: dict[str, JsonValue]
    attempt: int
