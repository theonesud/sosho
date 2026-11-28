import asyncio
import contextvars
from collections.abc import Coroutine, Generator
from contextlib import contextmanager

from dbos import DBOS, Queue, SetWorkflowID, SetWorkflowTimeout

from sosho_engine.errors import NotFoundError
from sosho_engine.execution.model import ACTIVE_STATUSES


async def get_queue(name: str) -> Queue:
    queue = await DBOS.retrieve_queue_async(name)
    if queue is None:
        raise NotFoundError(f"queue {name} is not registered")
    return queue


@contextmanager
def run_options(run_id: str, timeout_seconds: float | None) -> Generator[None]:
    with SetWorkflowID(run_id), SetWorkflowTimeout(timeout_seconds):
        yield


async def outside_workflow[T](work: Coroutine[None, None, T]) -> T:
    return await asyncio.create_task(work, context=contextvars.Context())


async def cancel_children(run_id: str) -> None:
    children = await outside_workflow(
        DBOS.list_workflows_async(
            parent_workflow_id=run_id,
            status=sorted(ACTIVE_STATUSES),
            load_input=False,
            load_output=False,
        )
    )
    for child in children:
        await outside_workflow(DBOS.cancel_workflow_async(child.workflow_id, cancel_children=True))
