from datetime import UTC, datetime

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Dialect,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    TypeDecorator,
    false,
)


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
    Column("stopping", Boolean, nullable=False, server_default=false()),
    Column("parent_run_id", String(64)),
    Column("parent_node_id", String(200)),
    Index("flow_runs_by_parent", "parent_run_id"),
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
    Column("usage", Text),
    Column("sub_run_id", String(64)),
    Index("flow_node_runs_by_run", "run_id"),
)

FLOW_WORKFLOWS = Table(
    "flow_workflows",
    METADATA,
    Column("id", String(64), primary_key=True),
    Column("name", String(200), nullable=False),
    Column("description", Text, nullable=False),
    Column("created_at", UtcDateTime, nullable=False),
)
FLOW_VERSIONS = Table(
    "flow_versions",
    METADATA,
    Column("workflow_id", String(64), ForeignKey("flow_workflows.id"), primary_key=True),
    Column("version", Integer, primary_key=True),
    Column("workflow", Text, nullable=False),
    Column("created_at", UtcDateTime, nullable=False),
)
EVENTS = Table(
    "flow_events",
    METADATA,
    Column("seq", Integer, primary_key=True, autoincrement=True),
    Column("run_id", String(64), nullable=False),
    Column("node_id", String(200)),
    Column("attempt", Integer),
    Column("kind", String(16), nullable=False),
    Column("status", String(16), nullable=False),
    Column("outputs", Text, nullable=False),
    Column("error", Text),
    Column("started_at", UtcDateTime),
    Column("finished_at", UtcDateTime),
    Column("sub_run_id", String(64)),
    Index("flow_events_by_run", "run_id", "seq"),
)
CATALOG = Table(
    "flow_catalog",
    METADATA,
    Column("name", String(64), primary_key=True),
    Column("value", Text, nullable=False),
    Column("updated_at", UtcDateTime, nullable=False),
)
LIBRARY_CODE = Table(
    "flow_library",
    METADATA,
    Column("item_id", String(64), primary_key=True),
    Column("version", Integer, primary_key=True),
    Column("name", String(200), nullable=False),
    Column("description", Text, nullable=False),
    Column("code", Text, nullable=False),
    Column("created_at", UtcDateTime, nullable=False),
)
HUMAN_REQUESTS = Table(
    "flow_human_requests",
    METADATA,
    Column("id", String(300), primary_key=True),
    Column("workflow_id", String(300), nullable=False),
    Column("dbos_id", String(300), nullable=False, server_default=""),
    Column("run_id", String(64), nullable=False),
    Column("node_id", String(200), nullable=False),
    Column("attempt", Integer, nullable=False),
    Column("message", Text, nullable=False),
    Column("fields", Text, nullable=False),
    Column("allow_reject", Boolean, nullable=False),
    Column("status", String(16), nullable=False),
    Column("answer", Text, nullable=False),
    Column("created_at", UtcDateTime, nullable=False),
    Column("answered_at", UtcDateTime),
    Index("flow_human_requests_by_run", "run_id", "status"),
)
