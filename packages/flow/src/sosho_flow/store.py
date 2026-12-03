import json
from datetime import UTC, datetime
from sqlite3 import Connection as SqliteConnection

from pydantic import JsonValue
from sqlalchemy import (
    Column,
    DateTime,
    Dialect,
    Engine,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    TypeDecorator,
    create_engine,
    delete,
    event,
    insert,
    select,
    update,
)
from sqlalchemy.engine import RowMapping
from sqlalchemy.pool import ConnectionPoolEntry

from sosho_flow.records import NodeRunRecord, RunDetail, RunRecord, RunSummary


class UtcDateTime(TypeDecorator[datetime]):
    impl = DateTime(timezone=True)
    cache_ok = True

    def process_result_value(self, value: datetime | None, dialect: Dialect) -> datetime | None:
        if value is None or value.tzinfo is not None:
            return value
        return value.replace(tzinfo=UTC)


METADATA = MetaData()
RUNS = Table(
    "flow_runs",
    METADATA,
    Column("id", String(64), primary_key=True),
    Column("workflow_id", String(64), nullable=False),
    Column("version", Integer, nullable=False),
    Column("status", String(16), nullable=False),
    Column("inputs", Text, nullable=False),
    Column("outputs", Text, nullable=False),
    Column("error", Text),
    Column("failed_node", String(200)),
    Column("started_at", UtcDateTime, nullable=False),
    Column("finished_at", UtcDateTime),
)
NODE_RUNS = Table(
    "flow_node_runs",
    METADATA,
    Column("id", String(300), primary_key=True),
    Column("run_id", String(64), ForeignKey("flow_runs.id", ondelete="CASCADE"), nullable=False),
    Column("node_id", String(200), nullable=False),
    Column("attempt", Integer, nullable=False),
    Column("status", String(16), nullable=False),
    Column("inputs", Text, nullable=False),
    Column("outputs", Text, nullable=False),
    Column("error", Text),
    Column("started_at", UtcDateTime, nullable=False),
    Column("finished_at", UtcDateTime, nullable=False),
    Index("flow_node_runs_by_run", "run_id"),
)


def _enable_foreign_keys(dbapi_connection: object, record: ConnectionPoolEntry) -> None:
    del record
    if isinstance(dbapi_connection, SqliteConnection):
        dbapi_connection.execute("PRAGMA foreign_keys=ON")


def _dump(values: dict[str, JsonValue]) -> str:
    return json.dumps(values, sort_keys=True)


def _load(text: str) -> dict[str, JsonValue]:
    loaded: dict[str, JsonValue] = json.loads(text)
    return loaded


def _run(row: RowMapping) -> RunRecord:
    return RunRecord.model_validate(
        {**row, "inputs": _load(row["inputs"]), "outputs": _load(row["outputs"])}
    )


def _node_run(row: RowMapping) -> NodeRunRecord:
    return NodeRunRecord.model_validate(
        {**row, "inputs": _load(row["inputs"]), "outputs": _load(row["outputs"])}
    )


class FlowStore:
    def __init__(self, url: str) -> None:
        sqlalchemy_url = url.replace("postgresql://", "postgresql+psycopg://", 1)
        self._engine: Engine = create_engine(sqlalchemy_url, pool_pre_ping=True)
        event.listen(self._engine, "connect", _enable_foreign_keys)

    def create_tables(self) -> None:
        METADATA.create_all(self._engine)

    def close(self) -> None:
        self._engine.dispose()

    def begin_run(self, record: RunRecord) -> None:
        values = {
            **record.model_dump(),
            "inputs": _dump(record.inputs),
            "outputs": _dump(record.outputs),
        }
        with self._engine.begin() as conn:
            conn.execute(delete(RUNS).where(RUNS.c.id == record.id))
            conn.execute(insert(RUNS).values(**values))

    def finish_run(self, run_id: str, summary: RunSummary, finished_at: datetime) -> None:
        values = {
            **summary.model_dump(),
            "outputs": _dump(summary.outputs),
            "finished_at": finished_at,
        }
        with self._engine.begin() as conn:
            conn.execute(update(RUNS).where(RUNS.c.id == run_id).values(**values))

    def save_node_run(self, record: NodeRunRecord) -> None:
        values = {
            **record.model_dump(),
            "inputs": _dump(record.inputs),
            "outputs": _dump(record.outputs),
        }
        with self._engine.begin() as conn:
            conn.execute(delete(NODE_RUNS).where(NODE_RUNS.c.id == record.id))
            conn.execute(insert(NODE_RUNS).values(**values))

    def read_run(self, run_id: str) -> RunDetail | None:
        with self._engine.connect() as conn:
            row = conn.execute(select(RUNS).where(RUNS.c.id == run_id)).mappings().first()
            if row is None:
                return None
            query = (
                select(NODE_RUNS)
                .where(NODE_RUNS.c.run_id == run_id)
                .order_by(NODE_RUNS.c.started_at, NODE_RUNS.c.attempt, NODE_RUNS.c.node_id)
            )
            return RunDetail(
                run=_run(row), node_runs=[_node_run(r) for r in conn.execute(query).mappings()]
            )
