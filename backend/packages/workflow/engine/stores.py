from datetime import datetime

from pydantic import JsonValue
from sqlalchemy import Engine

from backend.database.workflow.versions import (
    VersionRow,
    VersionSummary,
    WorkflowRepo,
    WorkflowSummary,
)
from backend.packages.workflow.domain.load import stored_form
from backend.packages.workflow.domain.nodes import Workflow
from backend.packages.workflow.domain.versions import VersionRecord


def _record(row: VersionRow) -> VersionRecord:
    return VersionRecord.model_validate(row.model_dump())


class VersionStore:
    def __init__(self, engine: Engine) -> None:
        self._repo = WorkflowRepo(engine)

    def create(
        self, workflow_id: str, name: str, description: str, workflow: Workflow, now: datetime
    ) -> VersionRecord:
        row = self._repo.create(workflow_id, name, description, stored_form(workflow), now)
        return _record(row)

    def rename(self, workflow_id: str, name: str) -> bool:
        return self._repo.rename(workflow_id, name)

    def delete(self, workflow_id: str) -> None:
        self._repo.delete(workflow_id)

    def list_all(self) -> list[WorkflowSummary]:
        return self._repo.list_all()

    def get(self, workflow_id: str) -> WorkflowSummary | None:
        return self._repo.get(workflow_id)

    def add_version(
        self, workflow_id: str, base_version: int, workflow: Workflow, now: datetime
    ) -> VersionRecord:
        row = self._repo.add_version(workflow_id, base_version, stored_form(workflow), now)
        return _record(row)

    def get_version(self, workflow_id: str, version: int | None) -> VersionRecord | None:
        row = self._repo.get_version(workflow_id, version)
        return _record(row) if row else None

    def raw_version(self, workflow_id: str, version: int) -> JsonValue:
        row = self._repo.get_version(workflow_id, version)
        return row.workflow if row else None

    def latest_versions(self) -> list[VersionRecord]:
        return [_record(row) for row in self._repo.latest_versions()]

    def list_versions(self, workflow_id: str) -> list[VersionSummary]:
        return self._repo.list_versions(workflow_id)
