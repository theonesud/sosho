from typing import LiteralString
from urllib.parse import quote

import psycopg
from live_support import POSTGRES_CONTAINER, POSTGRES_HOST, POSTGRES_PORT, container_env
from psycopg import Connection, sql
from psycopg.rows import TupleRow

WORKFLOW_DB = "sosho_workflow"
WORKFLOW_TABLES = (
    "workflow_workflows",
    "workflow_versions",
    "workflow_runs",
    "workflow_node_runs",
    "workflow_run_events",
    "workflow_human_requests",
)
DBOS_TABLES = ("workflow_status", "operation_outputs", "notifications")


def connect(dbname: str, autocommit: bool = False) -> Connection[TupleRow]:
    return psycopg.connect(
        host=POSTGRES_HOST,
        port=POSTGRES_PORT,
        user=container_env(POSTGRES_CONTAINER, "POSTGRES_USER"),
        password=container_env(POSTGRES_CONTAINER, "POSTGRES_PASSWORD"),
        dbname=dbname,
        autocommit=autocommit,
    )


def runs_of(prefix: str) -> list[tuple[str, str, str | None]]:
    query = "SELECT id, status, parent_run_id FROM workflow_runs WHERE starts_with(workflow_id, %s)"
    with connect(WORKFLOW_DB) as conn:
        return [
            (str(a), str(b), None if c is None else str(c))
            for a, b, c in conn.execute(query, (prefix,))
        ]


def _count(conn: Connection[TupleRow], query: LiteralString, value: object) -> int:
    row = conn.execute(query, (value,)).fetchone()
    return 0 if row is None else int(row[0])


def rows_left(prefix: str, run_ids: list[str]) -> dict[str, int]:
    patterns = [f"{run_id}%" for run_id in run_ids]
    with connect(WORKFLOW_DB) as conn:
        counts = {
            "workflow_workflows": _count(
                conn, "SELECT count(*) FROM workflow_workflows WHERE starts_with(id, %s)", prefix
            ),
            "workflow_versions": _count(
                conn,
                "SELECT count(*) FROM workflow_versions WHERE starts_with(workflow_id, %s)",
                prefix,
            ),
            "workflow_runs": _count(
                conn,
                "SELECT count(*) FROM workflow_runs WHERE starts_with(workflow_id, %s)",
                prefix,
            ),
            "workflow_node_runs": _count(
                conn,
                "SELECT count(*) FROM workflow_node_runs WHERE run_id = ANY(%s::text[])",
                run_ids,
            ),
            "workflow_run_events": _count(
                conn,
                "SELECT count(*) FROM workflow_run_events WHERE run_id = ANY(%s::text[])",
                run_ids,
            ),
            "workflow_human_requests": _count(
                conn,
                "SELECT count(*) FROM workflow_human_requests WHERE run_id = ANY(%s::text[])",
                run_ids,
            ),
            "dbos.workflow_status": _count(
                conn,
                "SELECT count(*) FROM dbos.workflow_status "
                "WHERE workflow_uuid LIKE ANY(%s::text[])",
                patterns,
            ),
        }
    return {name: count for name, count in counts.items() if count}


def table_counts(dbname: str) -> dict[str, int]:
    found: dict[str, int] = {}
    with connect(dbname) as conn:
        for schema, tables in ((None, WORKFLOW_TABLES), ("dbos", DBOS_TABLES)):
            for table in tables:
                ident = sql.Identifier(table) if schema is None else sql.Identifier(schema, table)
                row = conn.execute(sql.SQL("SELECT count(*) FROM {}").format(ident)).fetchone()
                count = 0 if row is None else int(row[0])
                if count:
                    found[table] = count
    return found


def database_url(dbname: str) -> str:
    user = quote(container_env(POSTGRES_CONTAINER, "POSTGRES_USER"), safe="")
    password = quote(container_env(POSTGRES_CONTAINER, "POSTGRES_PASSWORD"), safe="")
    return f"postgresql://{user}:{password}@{POSTGRES_HOST}:{POSTGRES_PORT}/{dbname}"


def database_exists(dbname: str) -> bool:
    query = "SELECT count(*) FROM pg_database WHERE datname = %s"
    with connect("postgres") as conn:
        return _count(conn, query, dbname) > 0


def recreate_database(dbname: str) -> None:
    with connect("postgres", autocommit=True) as conn:
        conn.execute(
            sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(dbname))
        )
        conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(dbname)))


def drop_database(dbname: str) -> None:
    with connect("postgres", autocommit=True) as conn:
        conn.execute(
            sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(dbname))
        )
