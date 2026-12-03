import asyncio
from contextlib import AsyncExitStack

import psycopg
from dbos import DBOS, DBOSConfig
from psycopg import sql
from sqlalchemy.engine import make_url

from sosho_flow import runtime, service, ticker
from sosho_flow.config import HOST_QUEUE, Settings
from sosho_flow.host_settings import HostSettings
from sosho_flow.service import Service

APP_NAME = "sosho-flow"
LISTEN_QUEUES: list[str] = []
EVERY_MINUTE = "0 * * * * *"


async def register_host_queue(concurrency: int) -> None:
    await DBOS.register_queue_async(
        HOST_QUEUE, worker_concurrency=concurrency, global_concurrency=concurrency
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
    }


async def _register_schedule() -> None:
    if await DBOS.get_schedule_async(ticker.SCHEDULE_NAME):
        await DBOS.delete_schedule_async(ticker.SCHEDULE_NAME)
    await DBOS.create_schedule_async(
        schedule_name=ticker.SCHEDULE_NAME,
        workflow_fn=ticker.schedule_tick,
        schedule=EVERY_MINUTE,
    )


async def launch(active: Service) -> None:
    async with AsyncExitStack() as stack:
        stack.push_async_callback(shutdown, active)
        sqlite = active.settings.sqlite_path()
        if sqlite is not None:
            await asyncio.to_thread(sqlite.parent.mkdir, parents=True, exist_ok=True)
        await asyncio.to_thread(ensure_database, active.settings.db_url)
        await asyncio.to_thread(active.store.create_tables)
        service.install(active)
        runtime.install(active.store)
        DBOS(config=dbos_config(active.settings))
        DBOS.listen_queues(LISTEN_QUEUES)
        await asyncio.to_thread(DBOS.launch)
        await register_host_queue(active.settings.host_queue_concurrency)
        await _register_schedule()
        stack.pop_all()


async def shutdown(active: Service) -> None:
    await asyncio.to_thread(DBOS.destroy)
    active.store.close()
