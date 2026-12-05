from pydantic import BaseModel, JsonValue

from sosho_flow.model import Workflow


class RunPayload(BaseModel):
    workflow: Workflow
    version: int
    inputs: dict[str, JsonValue]
    parent_run_id: str | None = None
    parent_node_id: str | None = None
