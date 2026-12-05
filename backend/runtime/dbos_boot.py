from typing import Protocol

from dbos import DBOS, DBOSConfig

from backend.packages.workflow.engine.routing import HOST_QUEUE

APP_NAME = "sosho-workflow"


class DbosSettings(Protocol):
    @property
    def db_url(self) -> str: ...

    @property
    def app_version(self) -> str: ...

    @property
    def executor_id(self) -> str: ...

    @property
    def poll_seconds(self) -> float: ...


def dbos_config(settings: DbosSettings) -> DBOSConfig:
    return {
        "name": APP_NAME,
        "system_database_url": settings.db_url,
        "application_version": settings.app_version,
        "executor_id": settings.executor_id,
        "log_level": "WARNING",
        "run_migrations": True,
        "notification_listener_polling_interval_sec": settings.poll_seconds,
    }


async def register_host_queue(concurrency: int, polling_seconds: float = 1.0) -> None:
    await DBOS.register_queue_async(
        HOST_QUEUE,
        worker_concurrency=concurrency,
        global_concurrency=concurrency,
        polling_interval_sec=polling_seconds,
    )
