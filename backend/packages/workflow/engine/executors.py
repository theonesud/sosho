from collections.abc import Mapping
from typing import Protocol

from pydantic import JsonValue

from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.domain.nodes import FunctionNode, Node, NodeType
from backend.packages.workflow.library.code.ids import is_code_item
from backend.packages.workflow.library.registry import ENGINE_ITEMS, LIBRARY


class Executor(Protocol):
    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]: ...


ExecutorTable = Mapping[NodeType, Executor]


class StartExecutor:
    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        del node
        return dict(inputs)


class EndExecutor:
    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        del node
        return dict(inputs)


class EngineFunctionExecutor:
    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        if not isinstance(node, FunctionNode):
            raise NodeError("This is not a function node.")
        item_id = node.settings.item
        item = ENGINE_ITEMS.get(item_id)
        if item is not None:
            wired = {port.name: port.type for port in node.inputs}
            return await item.run(item.wired_settings(dict(node.settings.settings), wired), inputs)
        if is_code_item(item_id):
            raise NodeError("Code nodes run only in the workflow host worker.")
        if item_id in LIBRARY:
            raise NodeError(f"The item {item_id} runs only in the workflow host worker.")
        raise NodeError(f"Library item {item_id} cannot run yet.")


def engine_executors() -> dict[NodeType, Executor]:
    return {"start": StartExecutor(), "end": EndExecutor(), "function": EngineFunctionExecutor()}
