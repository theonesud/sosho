import asyncio
import logging
import signal
from collections.abc import Mapping
from urllib.parse import quote

from pydantic import BaseModel

from sosho_engine import lifecycle
from sosho_engine.execution import runflow
from sosho_engine.execution.nodes import litellm_models
from sosho_engine.host.pi import terminate_all
from sosho_engine.runtime import ModelFactory, Runtime
from sosho_engine.settings import LOOPBACK_HOST, WORKER_EXECUTOR, Settings
from sosho_engine.spec.catalog import ToolRegistry, discover_skills
from sosho_engine.spec.kinds import DEFAULT_QUEUES, QueueLimits, QueueName
from sosho_engine.store.tables import WorkerBeat


class WorkerHealth(BaseModel):
    alive: bool
    version: str | None
    version_mismatch: bool


def worker_health(
    beats: list[WorkerBeat], app_version: str, now_ms: int, alive_seconds: float
) -> WorkerHealth:
    fresh = [beat for beat in beats if now_ms - beat.seen_ms <= alive_seconds * 1000]
    current = [beat for beat in fresh if beat.app_version == app_version]
    if current:
        return WorkerHealth(alive=True, version=app_version, version_mismatch=False)
    newest = max(fresh, key=lambda beat: beat.seen_ms, default=None)
    return WorkerHealth(
        alive=False,
        version=newest.app_version if newest else None,
        version_mismatch=newest is not None,
    )


logger = logging.getLogger(__name__)
DATABASE = "sosho_engine"


def worker_settings() -> Settings:
    base = Settings()
    update: dict[str, object] = {}
    if "executor_id" not in base.model_fields_set:
        update["executor_id"] = WORKER_EXECUTOR
    if "db_url" not in base.model_fields_set and base.pg_password is not None:
        user = quote(base.pg_user, safe="")
        password = quote(base.pg_password.get_secret_value(), safe="")
        update["db_url"] = (
            f"postgresql://{user}:{password}@{LOOPBACK_HOST}:{base.pg_port}/{DATABASE}"
        )
    return base.model_copy(update=update)


def publish_skills(active: Runtime, published: list[str]) -> list[str]:
    names = discover_skills(active.settings.skills_path())
    if names != published:
        active.store.replace_skills(names)
        logger.info("skill catalog has %d skills", len(names))
    return names


async def _heartbeat(active: Runtime) -> None:
    settings = active.settings
    published: list[str] = []
    while True:
        try:
            published = await asyncio.to_thread(publish_skills, active, published)
            await asyncio.to_thread(active.store.beat, settings.executor_id, settings.app_version)
        except Exception:
            logger.exception("worker heartbeat failed")
        await asyncio.sleep(settings.worker_beat_seconds)


async def serve(
    settings: Settings,
    models: ModelFactory,
    tools: ToolRegistry | None = None,
    queues: Mapping[QueueName, QueueLimits] = DEFAULT_QUEUES,
) -> None:
    active = lifecycle.build_runtime(settings, models, tools, queues)
    logger.info("host worker has %d workflow functions", len(runflow.REGISTERED))
    await lifecycle.launch(active, [QueueName.HOST])
    logger.info(
        "host worker started executor=%s app_version=%s queue=%s",
        settings.executor_id,
        settings.app_version,
        QueueName.HOST,
    )
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for number in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(number, stop.set)
    beat = asyncio.create_task(_heartbeat(active))
    try:
        await stop.wait()
    finally:
        beat.cancel()
        await asyncio.gather(beat, return_exceptions=True)
        terminate_all()
        await lifecycle.shutdown(active)
    logger.info("host worker stopped")


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    settings = worker_settings()
    asyncio.run(serve(settings, litellm_models(settings)))
