from collections.abc import Callable, Coroutine
from typing import Any

from dbos import DBOS, WorkflowHandleAsync
from pydantic import JsonValue

from sosho_flow.capabilities import HOST_ITEMS
from sosho_flow.code_items import is_code_item
from sosho_flow.config import HOST_QUEUE
from sosho_flow.errors import NodeError
from sosho_flow.model import AgentNode, FunctionNode, Node

Payload = dict[str, JsonValue]


def queue_for(node: Node) -> str | None:
    if isinstance(node, AgentNode):
        return HOST_QUEUE
    if isinstance(node, FunctionNode) and (
        is_code_item(node.settings.item) or node.settings.item in HOST_ITEMS
    ):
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
