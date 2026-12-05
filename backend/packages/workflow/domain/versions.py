from datetime import datetime

from pydantic import BaseModel, ConfigDict

from backend.packages.workflow.domain.nodes import Workflow


class VersionRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workflow_id: str
    version: int
    workflow: Workflow
    created_at: datetime
