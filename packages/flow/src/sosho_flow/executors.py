from typing import Protocol

from pydantic import JsonValue

from sosho_flow.agent_executor import AgentExecutor
from sosho_flow.code_exec import run_code
from sosho_flow.code_items import is_code_item
from sosho_flow.errors import NodeError
from sosho_flow.functions import LIBRARY
from sosho_flow.model import FunctionNode, Node, NodeType
from sosho_flow.render import render_text


class Executor(Protocol):
    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]: ...


class StartExecutor:
    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        del node
        return dict(inputs)


class EndExecutor:
    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        del node, inputs
        return {}


class FunctionExecutor:
    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        if not isinstance(node, FunctionNode):
            raise NodeError("This is not a function node.")
        if is_code_item(node.settings.item):
            return await run_code(node.settings.item, node.settings.settings, inputs)
        item = LIBRARY.get(node.settings.item)
        if item is None:
            raise NodeError(f"Library item {node.settings.item} cannot run yet.")
        settings = dict(node.settings.settings)
        for key in item.signature(settings).template_settings:
            if isinstance(text := settings.get(key), str):
                settings[key] = render_text(text, inputs)
        return await item.run(settings, inputs)


class HumanExecutor:
    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        del node, inputs
        raise NodeError("A Human node runs only in the flow-api run workflow.")


class WorkflowRefusal:
    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        del node, inputs
        raise NodeError("A Workflow node runs only in the flow-api run workflow.")


EXECUTORS: dict[NodeType, Executor] = {
    "start": StartExecutor(),
    "end": EndExecutor(),
    "function": FunctionExecutor(),
    "agent": AgentExecutor(),
    "human": HumanExecutor(),
    "workflow": WorkflowRefusal(),
}
