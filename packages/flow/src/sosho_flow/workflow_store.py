import json
from datetime import datetime

from pydantic import BaseModel, ConfigDict
from sqlalchemy import Connection, Engine, delete, func, insert, select, update
from sqlalchemy.engine import RowMapping
from sqlalchemy.exc import IntegrityError

from sosho_flow.model import Workflow
from sosho_flow.records import Record
from sosho_flow.tables import FLOW_VERSIONS, FLOW_WORKFLOWS


class WorkflowSummary(Record):
    id: str
    name: str
    description: str
    created_at: datetime
    latest_version: int | None = None


class VersionSummary(Record):
    version: int
    created_at: datetime


class VersionRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workflow_id: str
    version: int
    workflow: Workflow
    created_at: datetime


class WorkflowExistsError(Exception):
    pass


class VersionConflictError(Exception):
    def __init__(self, workflow_id: str, current_version: int) -> None:
        super().__init__(f"Workflow {workflow_id} is at version {current_version}.")
        self.current_version = current_version


class WorkflowStore:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    def create(self, workflow_id: str, name: str, description: str, now: datetime) -> None:
        values = {"id": workflow_id, "name": name, "description": description, "created_at": now}
        try:
            with self._engine.begin() as conn:
                conn.execute(insert(FLOW_WORKFLOWS).values(**values))
        except IntegrityError as error:
            raise WorkflowExistsError(f"Workflow {workflow_id} exists.") from error

    def rename(self, workflow_id: str, name: str) -> bool:
        query = update(FLOW_WORKFLOWS).where(FLOW_WORKFLOWS.c.id == workflow_id).values(name=name)
        with self._engine.begin() as conn:
            return conn.execute(query).rowcount == 1

    def delete(self, workflow_id: str) -> None:
        with self._engine.begin() as conn:
            conn.execute(delete(FLOW_VERSIONS).where(FLOW_VERSIONS.c.workflow_id == workflow_id))
            conn.execute(delete(FLOW_WORKFLOWS).where(FLOW_WORKFLOWS.c.id == workflow_id))

    def _summaries(self, only: str | None) -> list[WorkflowSummary]:
        latest = (
            select(FLOW_VERSIONS.c.workflow_id, func.max(FLOW_VERSIONS.c.version).label("latest"))
            .group_by(FLOW_VERSIONS.c.workflow_id)
            .subquery()
        )
        query = select(FLOW_WORKFLOWS, latest.c.latest.label("latest_version")).join(
            latest, latest.c.workflow_id == FLOW_WORKFLOWS.c.id, isouter=True
        )
        if only is not None:
            query = query.where(FLOW_WORKFLOWS.c.id == only)
        with self._engine.connect() as conn:
            rows = conn.execute(query.order_by(FLOW_WORKFLOWS.c.id)).mappings()
            return [WorkflowSummary.model_validate(dict(row)) for row in rows]

    def list_all(self) -> list[WorkflowSummary]:
        return self._summaries(None)

    def get(self, workflow_id: str) -> WorkflowSummary | None:
        found = self._summaries(workflow_id)
        return found[0] if found else None

    def _current(self, conn: Connection, workflow_id: str) -> int:
        query = select(func.max(FLOW_VERSIONS.c.version)).where(
            FLOW_VERSIONS.c.workflow_id == workflow_id
        )
        return conn.execute(query).scalar() or 0

    def add_version(
        self, workflow_id: str, base_version: int, workflow: Workflow, now: datetime
    ) -> VersionRecord:
        version = base_version + 1
        values = {
            "workflow_id": workflow_id,
            "version": version,
            "workflow": workflow.model_dump_json(),
            "created_at": now,
        }
        try:
            with self._engine.begin() as conn:
                current = self._current(conn, workflow_id)
                if current != base_version:
                    raise VersionConflictError(workflow_id, current)
                conn.execute(insert(FLOW_VERSIONS).values(**values))
        except IntegrityError as error:
            with self._engine.connect() as conn:
                current = self._current(conn, workflow_id)
            raise VersionConflictError(workflow_id, current) from error
        return VersionRecord(
            workflow_id=workflow_id, version=version, workflow=workflow, created_at=now
        )

    def get_version(self, workflow_id: str, version: int) -> VersionRecord | None:
        query = select(FLOW_VERSIONS).where(
            FLOW_VERSIONS.c.workflow_id == workflow_id, FLOW_VERSIONS.c.version == version
        )
        with self._engine.connect() as conn:
            row = conn.execute(query).mappings().first()
        return _version(row) if row else None

    def latest_versions(self) -> list[VersionRecord]:
        latest = (
            select(FLOW_VERSIONS.c.workflow_id, func.max(FLOW_VERSIONS.c.version).label("latest"))
            .group_by(FLOW_VERSIONS.c.workflow_id)
            .subquery()
        )
        query = select(FLOW_VERSIONS).join(
            latest,
            (latest.c.workflow_id == FLOW_VERSIONS.c.workflow_id)
            & (latest.c.latest == FLOW_VERSIONS.c.version),
        )
        with self._engine.connect() as conn:
            return [_version(row) for row in conn.execute(query).mappings()]

    def list_versions(self, workflow_id: str) -> list[VersionSummary]:
        query = (
            select(FLOW_VERSIONS.c.version, FLOW_VERSIONS.c.created_at)
            .where(FLOW_VERSIONS.c.workflow_id == workflow_id)
            .order_by(FLOW_VERSIONS.c.version)
        )
        with self._engine.connect() as conn:
            return [VersionSummary.model_validate(dict(r)) for r in conn.execute(query).mappings()]


def _version(row: RowMapping) -> VersionRecord:
    return VersionRecord.model_validate({**row, "workflow": json.loads(row["workflow"])})
