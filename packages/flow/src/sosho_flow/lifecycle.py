import psycopg
from dbos import DBOS, DBOSConfig
from psycopg import sql
from sqlalchemy.engine import make_url

from sosho_flow.config import HOST_QUEUE, Settings
from sosho_flow.host_settings import HostSettings

APP_NAME = "sosho-flow"


async def register_host_queue(concurrency: int, polling_seconds: float = 1.0) -> None:
    await DBOS.register_queue_async(
        HOST_QUEUE,
        worker_concurrency=concurrency,
        global_concurrency=concurrency,
        polling_interval_sec=polling_seconds,
    )


def ensure_database(url: str) -> None:
    parsed = make_url(url)
    if not parsed.drivername.startswith("postgresql") or parsed.database is None:
        return
    admin = parsed.set(drivername="postgresql", database="postgres")
    with psycopg.connect(admin.render_as_string(hide_password=False), autocommit=True) as conn:
        query = "SELECT 1 FROM pg_database WHERE datname = %s"
        if conn.execute(query, (parsed.database,)).fetchone() is None:
            conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(parsed.database)))


def dbos_config(settings: Settings | HostSettings) -> DBOSConfig:
    return {
        "name": APP_NAME,
        "system_database_url": settings.db_url,
        "application_version": settings.app_version,
        "executor_id": settings.executor_id,
        "log_level": "WARNING",
        "run_migrations": True,
        "notification_listener_polling_interval_sec": settings.poll_seconds,
    }


def version_problem(own: str, api: str | None) -> str | None:
    if api is None or api == own:
        return None
    return f"flow worker app_version={own} differs from flow-api app_version={api}"
