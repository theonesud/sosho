import json
from datetime import datetime

from pydantic import JsonValue
from sqlalchemy import Engine, delete, func, insert, select, update
from sqlalchemy.engine import RowMapping
from sqlalchemy.exc import IntegrityError

from backend.common.errors import ConflictError
from backend.database.versioned import VersionedRepo
from backend.database.workflow.records import Record
from backend.database.workflow.tables import WORKFLOW_VERSIONS, WORKFLOW_WORKFLOWS


class WorkflowSummary(Record):
    id: str
    name: str
    description: str
    created_at: datetime
    latest_version: int | None = None


class VersionSummary(Record):
    version: int
    created_at: datetime


class VersionRow(Record):
    workflow_id: str
    version: int
    workflow: JsonValue
    created_at: datetime


class WorkflowRepo:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine
        self._versions = VersionedRepo(engine, WORKFLOW_VERSIONS, "workflow_id")

    def create(
        self, workflow_id: str, name: str, description: str, workflow: JsonValue, now: datetime
    ) -> VersionRow:
        values = {"id": workflow_id, "name": name, "description": description, "created_at": now}
        first = {
            "workflow_id": workflow_id,
            "version": 1,
            "workflow": json.dumps(workflow),
            "created_at": now,
        }
        try:
            with self._engine.begin() as conn:
                conn.execute(insert(WORKFLOW_WORKFLOWS).values(**values))
                conn.execute(insert(WORKFLOW_VERSIONS).values(**first))
        except IntegrityError as error:
            raise ConflictError(f"Workflow {workflow_id} exists.") from error
        return VersionRow(workflow_id=workflow_id, version=1, workflow=workflow, created_at=now)

    def rename(self, workflow_id: str, name: str) -> bool:
        query = (
            update(WORKFLOW_WORKFLOWS)
            .where(WORKFLOW_WORKFLOWS.c.id == workflow_id)
            .values(name=name)
        )
        with self._engine.begin() as conn:
            return conn.execute(query).rowcount == 1

    def delete(self, workflow_id: str) -> None:
        with self._engine.begin() as conn:
            conn.execute(
                delete(WORKFLOW_VERSIONS).where(WORKFLOW_VERSIONS.c.workflow_id == workflow_id)
            )
            conn.execute(delete(WORKFLOW_WORKFLOWS).where(WORKFLOW_WORKFLOWS.c.id == workflow_id))

    def _summaries(self, only: str | None) -> list[WorkflowSummary]:
        latest = (
            select(
                WORKFLOW_VERSIONS.c.workflow_id,
                func.max(WORKFLOW_VERSIONS.c.version).label("latest"),
            )
            .group_by(WORKFLOW_VERSIONS.c.workflow_id)
            .subquery()
        )
        query = select(WORKFLOW_WORKFLOWS, latest.c.latest.label("latest_version")).join(
            latest, latest.c.workflow_id == WORKFLOW_WORKFLOWS.c.id, isouter=True
        )
        if only is not None:
            query = query.where(WORKFLOW_WORKFLOWS.c.id == only)
        with self._engine.connect() as conn:
            rows = conn.execute(query.order_by(WORKFLOW_WORKFLOWS.c.id)).mappings()
            return [WorkflowSummary.model_validate(dict(row)) for row in rows]

    def list_all(self) -> list[WorkflowSummary]:
        return self._summaries(None)

    def get(self, workflow_id: str) -> WorkflowSummary | None:
        found = self._summaries(workflow_id)
        return found[0] if found else None

    def add_version(
        self, workflow_id: str, base_version: int, workflow: JsonValue, now: datetime
    ) -> VersionRow:
        version = base_version + 1
        values = {
            "workflow_id": workflow_id,
            "version": version,
            "workflow": json.dumps(workflow),
            "created_at": now,
        }
        try:
            with self._engine.begin() as conn:
                current = self._versions.current_version(conn, workflow_id)
                if current != base_version:
                    raise _conflict(workflow_id, current)
                conn.execute(insert(WORKFLOW_VERSIONS).values(**values))
        except IntegrityError as error:
            with self._engine.connect() as conn:
                current = self._versions.current_version(conn, workflow_id)
            raise _conflict(workflow_id, current) from error
        return VersionRow(
            workflow_id=workflow_id, version=version, workflow=workflow, created_at=now
        )

    def get_version(self, workflow_id: str, version: int | None) -> VersionRow | None:
        if version is None:
            summary = self.get(workflow_id)
            version = summary.latest_version if summary else None
        if version is None:
            return None
        row = self._versions.get_row(workflow_id, version)
        return _version(row) if row else None

    def latest_versions(self) -> list[VersionRow]:
        return [_version(row) for row in self._versions.latest_rows()]

    def list_versions(self, workflow_id: str) -> list[VersionSummary]:
        query = (
            select(WORKFLOW_VERSIONS.c.version, WORKFLOW_VERSIONS.c.created_at)
            .where(WORKFLOW_VERSIONS.c.workflow_id == workflow_id)
            .order_by(WORKFLOW_VERSIONS.c.version)
        )
        with self._engine.connect() as conn:
            return [VersionSummary.model_validate(dict(r)) for r in conn.execute(query).mappings()]


def _conflict(workflow_id: str, current: int) -> ConflictError:
    return ConflictError(f"Workflow {workflow_id} is at version {current}.", current)


def _version(row: RowMapping) -> VersionRow:
    return VersionRow.model_validate({**row, "workflow": json.loads(row["workflow"])})
