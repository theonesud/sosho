import asyncio
import logging
import signal

from dbos import DBOS

from sosho_flow import runtime
from sosho_flow.agent_gate import RoleGate, role_limits
from sosho_flow.agent_pi import terminate_all
from sosho_flow.agent_tools import publish_tools
from sosho_flow.config import HOST_QUEUE
from sosho_flow.host_runtime import HostRuntime
from sosho_flow.host_runtime import install as install_host
from sosho_flow.host_settings import HostSettings, worker_settings
from sosho_flow.lifecycle import dbos_config, register_host_queue
from sosho_flow.store import FlowStore

logger = logging.getLogger(__name__)


async def _publish(settings: HostSettings) -> None:
    try:
        count = await publish_tools(settings)
        logger.info("flow worker published %d pi tools", count)
    except Exception:
        logger.exception("flow worker could not publish the pi tools")


async def serve(settings: HostSettings) -> None:
    store = FlowStore(settings.db_url)
    await asyncio.to_thread(store.create_tables)
    runtime.install(store)
    limits = await asyncio.to_thread(role_limits, settings.models_file)
    install_host(HostRuntime(settings, RoleGate(limits)))
    DBOS(config=dbos_config(settings))
    DBOS.listen_queues([HOST_QUEUE])
    await asyncio.to_thread(DBOS.launch)
    await register_host_queue(settings.host_queue_concurrency)
    logger.info(
        "flow worker started executor=%s app_version=%s queue=%s",
        settings.executor_id,
        settings.app_version,
        HOST_QUEUE,
    )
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
        store.close()
    logger.info("flow worker stopped")


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    asyncio.run(serve(worker_settings()))
