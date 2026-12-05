import asyncio
from collections.abc import AsyncIterator

from backend.database.workflow.store import WorkflowStore
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.reruns import active_reruns

POLL_SECONDS = 0.25
RUNNING = "running"


def parse_last_event_id(value: str | None) -> int:
    try:
        return max(int(value), 0) if value else 0
    except ValueError:
        return 0


async def _tree_busy(store: WorkflowStore, run_id: str) -> bool:
    for member in await asyncio.to_thread(store.run_tree, run_id):
        if await active_reruns(member):
            return True
    return False


async def event_frames(run_id: str, last: int) -> AsyncIterator[str]:
    store = engine_context.current().store
    while True:
        status = await asyncio.to_thread(store.run_status, run_id)
        busy = await _tree_busy(store, run_id)
        found = await asyncio.to_thread(store.tree_events_after, run_id, last)
        for item in found:
            last = item.seq
            yield f"id: {item.seq}\ndata: {item.model_dump_json()}\n\n"
        if not found:
            if status is not None and status != RUNNING and not busy:
                break
            await asyncio.sleep(POLL_SECONDS)
    yield "event: end\ndata: {}\n\n"
