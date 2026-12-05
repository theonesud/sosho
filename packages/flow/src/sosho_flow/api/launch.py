import asyncio
from contextlib import AsyncExitStack

from dbos import DBOS

from sosho_flow import runtime, service, ticker
from sosho_flow.config import TICK_QUEUE
from sosho_flow.human import repair_replies
from sosho_flow.lifecycle import dbos_config, ensure_database, register_host_queue
from sosho_flow.service import Service

API_QUEUES = [TICK_QUEUE]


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
        DBOS.listen_queues(API_QUEUES)
        await asyncio.to_thread(DBOS.launch)
        await register_host_queue(
            active.settings.host_queue_concurrency, active.settings.poll_seconds
        )
        await ticker.register_schedule()
        await repair_replies()
        stack.pop_all()


async def shutdown(active: Service) -> None:
    await asyncio.to_thread(DBOS.destroy)
    active.store.close()
