import json
import time
from collections.abc import Callable
from datetime import UTC, datetime
from sqlite3 import Connection as SqliteConnection

from pydantic import JsonValue
from sqlalchemy import (
    Connection,
    Engine,
    Select,
    create_engine,
    delete,
    event,
    func,
    insert,
    inspect,
    select,
    update,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.pool import ConnectionPoolEntry

from sosho_engine.errors import ConflictError, NotFoundError, VersionConflictError
from sosho_engine.spec.models import Workflow
from sosho_engine.store.tables import (
    HOOK_TOKENS,
    METADATA,
    REPLIES,
    RUNS,
    SCHEMA_TABLE,
    SKILLS,
    TRIGGERS,
    VERSIONS,
    WORKERS,
    WORKFLOWS,
    TriggerRow,
    VersionSummary,
    WorkerBeat,
    WorkflowSummary,
)

SCHEMA_VERSION = 2
SCHEMA_ROW = "schema_version"


def utc_now() -> datetime:
    return datetime.now(UTC)


def _enable_foreign_keys(dbapi_connection: object, record: ConnectionPoolEntry) -> None:
    del record
    if isinstance(dbapi_connection, SqliteConnection):
        dbapi_connection.execute("PRAGMA foreign_keys=ON")


def _stored_schema_version(conn: Connection) -> str | None:
    names = set(inspect(conn).get_table_names())
    if SCHEMA_TABLE.name in names:
        query = select(SCHEMA_TABLE.c.value).where(SCHEMA_TABLE.c.name == SCHEMA_ROW)
        return conn.execute(query).scalar()
    return "0" if any(name.startswith("engine_") for name in names) else None


type TriggerColumns = tuple[str, str, int, str, str | None]


def _trigger_rows(conn: Connection, query: Select[TriggerColumns]) -> list[TriggerRow]:
    return [
        TriggerRow(
            workflow_id=row.workflow_id,
            node_id=row.node_id,
            version=row.version,
            mode=row.mode,
            ref=row.ref,
        )
        for row in conn.execute(query)
    ]


def _upgrade_node(node: JsonValue) -> JsonValue:
    if not isinstance(node, dict):
        return node
    if node.get("kind") == "human":
        needs_value = node.get("default_action") in ("input", "edit")
        if needs_value and node.get("default_value") is None:
            return {**node, "default_value": ""}
        return node
    if node.get("kind") != "skill":
        return node
    upgraded = {key: value for key, value in node.items() if key not in ("skill", "task")}
    upgraded["kind"] = "agent"
    upgraded["skills"] = [node.get("skill")]
    upgraded["instructions"] = f"Use the skill {node.get('skill')} for this task."
    upgraded["prompt"] = node.get("task")
    return upgraded


def _upgrade_policy(policy: JsonValue) -> JsonValue:
    if not isinstance(policy, dict):
        return policy
    kinds = policy.get("allowed_kinds")
    if not isinstance(kinds, list):
        return policy
    renamed: list[JsonValue] = ["agent" if kind == "skill" else kind for kind in kinds]
    unique: list[JsonValue] = []
    for kind in renamed:
        if kind not in unique:
            unique.append(kind)
    return {**policy, "allowed_kinds": unique}


def upgrade_legacy_spec(spec: JsonValue) -> JsonValue:
    if not isinstance(spec, dict):
        return spec
    upgraded = dict(spec)
    nodes = upgraded.get("nodes")
    if isinstance(nodes, list):
        upgraded["nodes"] = [_upgrade_node(node) for node in nodes]
    if "policy" in upgraded:
        upgraded["policy"] = _upgrade_policy(upgraded["policy"])
    return upgraded


class Store:
    def __init__(self, url: str, clock: Callable[[], datetime] = utc_now) -> None:
        sqlalchemy_url = url.replace("postgresql://", "postgresql+psycopg://", 1)
        self._engine: Engine = create_engine(sqlalchemy_url, pool_pre_ping=True)
        event.listen(self._engine, "connect", _enable_foreign_keys)
        self._clock = clock

    def create_tables(self) -> None:
        with self._engine.begin() as conn:
            found = _stored_schema_version(conn)
        if found not in (None, str(SCHEMA_VERSION)):
            raise RuntimeError(
                f"the database has schema version {found} but this engine expects "
                f"{SCHEMA_VERSION}; delete the database and start again"
            )
        METADATA.create_all(self._engine)
        try:
            with self._engine.begin() as conn:
                conn.execute(
                    insert(SCHEMA_TABLE).values(name=SCHEMA_ROW, value=str(SCHEMA_VERSION))
                )
        except IntegrityError:
            return

    def close(self) -> None:
        self._engine.dispose()

    def create_workflow(
        self, workflow_id: str, name: str, description: str | None, first: Workflow | None = None
    ) -> None:
        values = {"id": workflow_id, "name": name, "description": description}
        try:
            with self._engine.begin() as conn:
                conn.execute(insert(WORKFLOWS).values(**values, created_at=self._clock()))
                if first is not None:
                    conn.execute(insert(VERSIONS).values(**self._version_values(first)))
        except IntegrityError as error:
            if self._workflow_exists(workflow_id):
                raise ConflictError(f"workflow {workflow_id} exists") from error
            raise

    def _workflow_exists(self, workflow_id: str) -> bool:
        query = select(WORKFLOWS.c.id).where(WORKFLOWS.c.id == workflow_id)
        with self._engine.connect() as conn:
            return conn.execute(query).first() is not None

    def _version_values(self, spec: Workflow) -> dict[str, object]:
        return {
            "workflow_id": spec.id,
            "version": spec.version,
            "name": spec.name,
            "spec": spec.model_dump_json(),
            "created_at": self._clock(),
        }

    def list_workflows(self) -> list[WorkflowSummary]:
        return self._summaries(None)

    def _summaries(self, workflow_id: str | None) -> list[WorkflowSummary]:
        latest = (
            select(VERSIONS.c.workflow_id, func.max(VERSIONS.c.version).label("latest"))
            .group_by(VERSIONS.c.workflow_id)
            .subquery()
        )
        query = (
            select(WORKFLOWS, latest.c.latest)
            .join(latest, latest.c.workflow_id == WORKFLOWS.c.id, isouter=True)
            .order_by(WORKFLOWS.c.id)
        )
        if workflow_id is not None:
            query = query.where(WORKFLOWS.c.id == workflow_id)
        with self._engine.connect() as conn:
            return [
                WorkflowSummary(
                    id=row.id,
                    name=row.name,
                    description=row.description,
                    created_at=row.created_at.isoformat(),
                    latest_version=row.latest,
                )
                for row in conn.execute(query)
            ]

    def get_workflow(self, workflow_id: str) -> WorkflowSummary:
        found = self._summaries(workflow_id)
        if not found:
            raise NotFoundError(f"workflow {workflow_id} not found")
        return found[0]

    def update_workflow(self, workflow_id: str, name: str | None, description: str | None) -> None:
        self.get_workflow(workflow_id)
        pairs = (("name", name), ("description", description))
        values = {field: value for field, value in pairs if value is not None}
        if values:
            statement = update(WORKFLOWS).where(WORKFLOWS.c.id == workflow_id).values(**values)
            with self._engine.begin() as conn:
                conn.execute(statement)

    def delete_workflow(self, workflow_id: str) -> None:
        self.get_workflow(workflow_id)
        with self._engine.begin() as conn:
            conn.execute(delete(WORKFLOWS).where(WORKFLOWS.c.id == workflow_id))

    def add_version(self, workflow_id: str, base_version: int, spec: Workflow) -> Workflow:
        try:
            with self._engine.begin() as conn:
                query = select(func.max(VERSIONS.c.version)).where(
                    VERSIONS.c.workflow_id == workflow_id
                )
                current = conn.execute(query).scalar() or 0
                if current != base_version or spec.version != base_version + 1:
                    raise VersionConflictError(workflow_id, current)
                conn.execute(insert(VERSIONS).values(**self._version_values(spec)))
        except IntegrityError as error:
            current = self.get_workflow(workflow_id).latest_version or 0
            raise VersionConflictError(workflow_id, current) from error
        return spec

    def get_version(self, workflow_id: str, version: int | None) -> Workflow:
        query = select(VERSIONS.c.spec).where(VERSIONS.c.workflow_id == workflow_id)
        if version:
            query = query.where(VERSIONS.c.version == version)
        else:
            query = query.order_by(VERSIONS.c.version.desc()).limit(1)
        with self._engine.connect() as conn:
            text = conn.execute(query).scalar()
        if text is None:
            raise NotFoundError(f"workflow {workflow_id} version {version or 'latest'} not found")
        return Workflow.model_validate(upgrade_legacy_spec(json.loads(text)))

    def list_versions(self, workflow_id: str) -> list[VersionSummary]:
        self.get_workflow(workflow_id)
        query = (
            select(VERSIONS.c.version, VERSIONS.c.name, VERSIONS.c.created_at)
            .where(VERSIONS.c.workflow_id == workflow_id)
            .order_by(VERSIONS.c.version)
        )
        with self._engine.connect() as conn:
            return [
                VersionSummary(
                    version=row.version, name=row.name, created_at=row.created_at.isoformat()
                )
                for row in conn.execute(query)
            ]

    def save_binding(
        self, workflow_id: str, rows: list[TriggerRow], tokens: dict[str, str]
    ) -> None:
        with self._engine.begin() as conn:
            conn.execute(delete(TRIGGERS).where(TRIGGERS.c.workflow_id == workflow_id))
            for row in rows:
                conn.execute(insert(TRIGGERS).values(**row.model_dump()))
            conn.execute(delete(HOOK_TOKENS).where(HOOK_TOKENS.c.workflow_id == workflow_id))
            for node_id, token in tokens.items():
                conn.execute(
                    insert(HOOK_TOKENS).values(
                        workflow_id=workflow_id, node_id=node_id, token=token
                    )
                )

    def clear_binding(self, workflow_id: str) -> None:
        with self._engine.begin() as conn:
            conn.execute(delete(TRIGGERS).where(TRIGGERS.c.workflow_id == workflow_id))
            conn.execute(delete(HOOK_TOKENS).where(HOOK_TOKENS.c.workflow_id == workflow_id))

    def token_pairs(self) -> list[tuple[str, str]]:
        with self._engine.connect() as conn:
            query = select(HOOK_TOKENS.c.workflow_id, HOOK_TOKENS.c.node_id)
            return [(row.workflow_id, row.node_id) for row in conn.execute(query)]

    def delete_version(self, workflow_id: str, version: int) -> None:
        with self._engine.begin() as conn:
            conn.execute(
                delete(VERSIONS).where(
                    VERSIONS.c.workflow_id == workflow_id, VERSIONS.c.version == version
                )
            )

    def get_tokens(self, workflow_id: str) -> dict[str, str]:
        query = select(HOOK_TOKENS).where(HOOK_TOKENS.c.workflow_id == workflow_id)
        with self._engine.connect() as conn:
            return {row.node_id: row.token for row in conn.execute(query)}

    def set_token(self, workflow_id: str, node_id: str, token: str) -> None:
        with self._engine.begin() as conn:
            conn.execute(
                delete(HOOK_TOKENS).where(
                    HOOK_TOKENS.c.workflow_id == workflow_id, HOOK_TOKENS.c.node_id == node_id
                )
            )
            conn.execute(
                insert(HOOK_TOKENS).values(workflow_id=workflow_id, node_id=node_id, token=token)
            )

    def list_triggers(self, workflow_id: str | None = None) -> list[TriggerRow]:
        query = select(TRIGGERS)
        if workflow_id is not None:
            query = query.where(TRIGGERS.c.workflow_id == workflow_id)
        with self._engine.connect() as conn:
            return _trigger_rows(conn, query)

    def finished_triggers(self, source_workflow_id: str) -> list[TriggerRow]:
        query = select(TRIGGERS).where(
            TRIGGERS.c.mode == "workflow_finished", TRIGGERS.c.ref == source_workflow_id
        )
        with self._engine.connect() as conn:
            return _trigger_rows(conn, query)

    def claim_reply(self, run_id: str) -> bool:
        try:
            with self._engine.begin() as conn:
                conn.execute(insert(REPLIES).values(run_id=run_id))
        except IntegrityError:
            return False
        return True

    def release_reply(self, run_id: str) -> None:
        with self._engine.begin() as conn:
            conn.execute(delete(REPLIES).where(REPLIES.c.run_id == run_id))

    def register_run(self, run_id: str, workflow_id: str) -> None:
        values = {
            "run_id": run_id,
            "workflow_id": workflow_id,
            "created_at": self._clock(),
        }
        try:
            with self._engine.begin() as conn:
                conn.execute(insert(RUNS).values(**values))
        except IntegrityError:
            if not self.run_exists(run_id):
                raise

    def run_exists(self, run_id: str) -> bool:
        with self._engine.connect() as conn:
            return (
                conn.execute(select(RUNS.c.run_id).where(RUNS.c.run_id == run_id)).first()
                is not None
            )

    def forget_runs(self, run_ids: list[str]) -> None:
        with self._engine.begin() as conn:
            for start in range(0, len(run_ids), 500):
                chunk = run_ids[start : start + 500]
                conn.execute(delete(REPLIES).where(REPLIES.c.run_id.in_(chunk)))
                conn.execute(delete(RUNS).where(RUNS.c.run_id.in_(chunk)))

    def run_ids(self, workflow_id: str, limit: int, offset: int) -> list[str]:
        query = (
            select(RUNS.c.run_id)
            .where(RUNS.c.workflow_id == workflow_id)
            .order_by(RUNS.c.created_at.desc(), RUNS.c.run_id)
            .limit(limit)
            .offset(offset)
        )
        with self._engine.connect() as conn:
            return [row.run_id for row in conn.execute(query)]

    def replace_skills(self, names: list[str]) -> None:
        with self._engine.begin() as conn:
            conn.execute(delete(SKILLS))
            for name in names:
                conn.execute(insert(SKILLS).values(name=name))

    def list_skills(self) -> list[str]:
        with self._engine.connect() as conn:
            return [row.name for row in conn.execute(select(SKILLS).order_by(SKILLS.c.name))]

    def beat(self, executor_id: str, app_version: str) -> None:
        values = {
            "executor_id": executor_id,
            "app_version": app_version,
            "seen_ms": time.time_ns() // 10**6,
        }
        with self._engine.begin() as conn:
            conn.execute(delete(WORKERS).where(WORKERS.c.executor_id == executor_id))
            conn.execute(insert(WORKERS).values(**values))

    def workers(self) -> list[WorkerBeat]:
        with self._engine.connect() as conn:
            return [
                WorkerBeat(
                    executor_id=row.executor_id, app_version=row.app_version, seen_ms=row.seen_ms
                )
                for row in conn.execute(select(WORKERS))
            ]
