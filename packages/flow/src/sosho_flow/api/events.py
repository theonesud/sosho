import asyncio
from collections.abc import AsyncIterator

from sosho_flow import service
from sosho_flow.runs import active_reruns

POLL_SECONDS = 0.25
RUNNING = "running"


def parse_last_event_id(value: str | None) -> int:
    try:
        return max(int(value), 0) if value else 0
    except ValueError:
        return 0


async def event_frames(run_id: str, last: int) -> AsyncIterator[str]:
    store = service.current().store
    while True:
        status = await asyncio.to_thread(store.run_status, run_id)
        busy = await active_reruns(run_id)
        found = await asyncio.to_thread(store.tree_events_after, run_id, last)
        for item in found:
            last = item.seq
            yield f"id: {item.seq}\ndata: {item.model_dump_json()}\n\n"
        if not found:
            if status is not None and status != RUNNING and not busy:
                break
            await asyncio.sleep(POLL_SECONDS)
    yield "event: end\ndata: {}\n\n"
