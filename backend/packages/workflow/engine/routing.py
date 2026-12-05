from collections.abc import Callable, Coroutine
from typing import Any

from dbos import DBOS, WorkflowHandleAsync
from pydantic import JsonValue

from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.domain.nodes import AgentNode, FunctionNode, Node
from backend.packages.workflow.library.registry import placement_of

HOST_QUEUE = "workflow_host"
TICK_QUEUE = "workflow_ticks"
Payload = dict[str, JsonValue]


def queue_for(node: Node) -> str | None:
    if isinstance(node, AgentNode):
        return HOST_QUEUE
    if isinstance(node, FunctionNode) and placement_of(node.settings.item) == "host":
        return HOST_QUEUE
    return None


async def start_on[T](
    function: Callable[[Payload], Coroutine[Any, Any, T]], payload: Payload, queue_name: str | None
) -> WorkflowHandleAsync[T]:
    if queue_name is None:
        return await DBOS.start_workflow_async(function, payload)
    queue = await DBOS.retrieve_queue_async(queue_name)
    if queue is None:
        raise NodeError(f"The queue {queue_name} is not registered.")
    return await queue.enqueue_async(function, payload)
