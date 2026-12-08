from datetime import datetime

from pydantic import BaseModel, ConfigDict, JsonValue, field_validator

from backend.packages.workflow.domain.nodes import Workflow
from backend.packages.workflow.domain.upgrade import upgrade


class VersionRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workflow_id: str
    version: int
    workflow: Workflow
    created_at: datetime

    @field_validator("workflow", mode="before")
    @classmethod
    def _upgraded(cls, value: JsonValue | Workflow) -> JsonValue | Workflow:
        return value if isinstance(value, Workflow) else upgrade(value)
