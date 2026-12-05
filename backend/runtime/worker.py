import asyncio
import logging
import signal

import httpx
from dbos import DBOS

from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.routing import HOST_QUEUE
from backend.packages.workflow.engine.workflows import REGISTERED
from backend.packages.workflow.host.agent.pi import terminate_all
from backend.packages.workflow.host.agent.tool_catalog import publish_tools
from backend.packages.workflow.host.context import HostContext
from backend.packages.workflow.host.context import install as install_host
from backend.packages.workflow.host.executors import host_executors
from backend.packages.workflow.host.gate import RoleGate, role_limits
from backend.packages.workflow.host.settings import HostSettings, worker_settings
from backend.runtime.dbos_boot import dbos_config, register_host_queue

logger = logging.getLogger(__name__)


def version_problem(own: str, api: str | None) -> str | None:
    if api is None or api == own:
        return None
    return f"workflow worker app_version={own} differs from workflow-api app_version={api}"


async def _publish(settings: HostSettings) -> None:
    try:
        count = await publish_tools(settings)
        logger.info("workflow worker published %d pi tools", count)
    except Exception:
        logger.exception("workflow worker could not publish the pi tools")


def _api_version(url: str) -> str | None:
    try:
        reply = httpx.get(f"{url}/health", timeout=3.0)
        return str(reply.json()["app_version"])
    except (httpx.HTTPError, ValueError, KeyError):
        logger.warning(
            "workflow worker could not read the workflow-api version from %s/health", url
        )
        return None


async def check_version(settings: HostSettings) -> None:
    api = await asyncio.to_thread(_api_version, settings.api_base())
    problem = version_problem(settings.app_version, api)
    if problem:
        logger.error("%s. Queued runs wait until both use one version.", problem)


async def serve(settings: HostSettings) -> None:
    ctx = engine_context.build(settings, host_executors())
    await asyncio.to_thread(ctx.store.create_tables)
    engine_context.install(ctx)
    limits = await asyncio.to_thread(role_limits, settings.models_file)
    install_host(HostContext(settings, RoleGate(limits)))
    DBOS(config=dbos_config(settings))
    DBOS.listen_queues([HOST_QUEUE])
    logger.info("workflow worker registered %d workflows", len(REGISTERED))
    await asyncio.to_thread(DBOS.launch)
    await register_host_queue(settings.host_queue_concurrency, settings.poll_seconds)
    logger.info(
        "workflow worker started executor=%s app_version=%s queue=%s",
        settings.executor_id,
        settings.app_version,
        HOST_QUEUE,
    )
    await check_version(settings)
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for number in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(number, stop.set)
    publisher = asyncio.create_task(_publish(settings))
    try:
        await stop.wait()
    finally:
        publisher.cancel()
        await asyncio.gather(publisher, return_exceptions=True)
        terminate_all()
        await asyncio.to_thread(DBOS.destroy)
        ctx.store.close()
    logger.info("workflow worker stopped")


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    asyncio.run(serve(worker_settings()))
