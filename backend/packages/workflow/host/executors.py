from pydantic import JsonValue

from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.domain.nodes import FunctionNode, Node, NodeType
from backend.packages.workflow.engine.executors import (
    EngineFunctionExecutor,
    Executor,
    ExecutorTable,
    engine_executors,
)
from backend.packages.workflow.host.agent.executor import AgentExecutor
from backend.packages.workflow.host.capabilities.registry import RUNNERS
from backend.packages.workflow.host.code.runner import run_code
from backend.packages.workflow.library.code.ids import is_code_item


class HostFunctionExecutor:
    def __init__(self) -> None:
        self._engine = EngineFunctionExecutor()

    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        if not isinstance(node, FunctionNode):
            raise NodeError("This is not a function node.")
        item = node.settings.item
        if is_code_item(item):
            return await run_code(item, node.settings.settings, inputs)
        runner = RUNNERS.get(item)
        if runner is not None:
            return await runner.run(dict(node.settings.settings), inputs)
        return await self._engine.run(node, inputs)


def host_executors() -> ExecutorTable:
    table: dict[NodeType, Executor] = engine_executors()
    table["agent"] = AgentExecutor()
    table["function"] = HostFunctionExecutor()
    return table
