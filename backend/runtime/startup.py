import asyncio
import logging
from contextlib import AsyncExitStack

from dbos import DBOS

from backend.database.engine import ensure_database
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine import tick
from backend.packages.workflow.engine.human_reply import repair_replies
from backend.packages.workflow.engine.routing import TICK_QUEUE
from backend.packages.workflow.engine.workflows import REGISTERED
from backend.runtime.context import AppContext
from backend.runtime.dbos_boot import dbos_config, register_host_queue

API_QUEUES = [TICK_QUEUE]
logger = logging.getLogger(__name__)


async def launch(ctx: AppContext) -> None:
    settings = ctx.settings
    store = ctx.workflow.store
    async with AsyncExitStack() as stack:
        stack.push_async_callback(shutdown, ctx)
        sqlite = settings.sqlite_path()
        if sqlite is not None:
            await asyncio.to_thread(sqlite.parent.mkdir, parents=True, exist_ok=True)
        await asyncio.to_thread(ensure_database, settings.db_url)
        await asyncio.to_thread(store.create_tables)
        engine_context.install(ctx.workflow)
        DBOS(config=dbos_config(settings))
        DBOS.listen_queues(API_QUEUES)
        logger.info("workflow api registered %d workflows", len(REGISTERED))
        await asyncio.to_thread(DBOS.launch)
        await register_host_queue(settings.host_queue_concurrency, settings.poll_seconds)
        await tick.register_schedule()
        await repair_replies()
        stack.pop_all()


async def shutdown(ctx: AppContext) -> None:
    await asyncio.to_thread(DBOS.destroy)
    ctx.workflow.store.close()
