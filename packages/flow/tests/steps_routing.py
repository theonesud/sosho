import asyncio
from pathlib import Path

from agent_fixtures import FIELDS, agent
from capability_support import run_item
from code_support import code_workflow
from runner_support import convert, end_node, start_node
from sosho_flow import (
    AgentNode,
    AgentSettings,
    FlowStore,
    FunctionNode,
    FunctionSettings,
    install_store,
)
from sosho_flow.capabilities import HOST_ITEMS
from sosho_flow.config import HOST_QUEUE
from sosho_flow.node_run import execute_node
from sosho_flow.queues import queue_for

DOUBLE = "def f(a: int) -> int:\n    return a * 2\n"


def function_node(item: str, settings: dict[str, object]) -> FunctionNode:
    return FunctionNode(
        id="c", settings=FunctionSettings.model_validate({"item": item, "settings": settings})
    )


def agent_nodes_use_the_host_queue_and_start_end_convert_nodes_use_none() -> None:
    assert queue_for(agent("main", [])) == HOST_QUEUE == "flow_host"
    assert queue_for(agent("decision", FIELDS)) == HOST_QUEUE
    others = [start_node(), end_node(), convert("c", "number", "text")]
    assert [queue_for(node) for node in others] == [None, None, None]


def code_nodes_and_capability_items_use_the_host_queue() -> None:
    assert queue_for(function_node("code:inline", {"code": "x"})) == HOST_QUEUE
    assert queue_for(function_node("code:demo", {"version": 1})) == HOST_QUEUE
    assert HOST_ITEMS
    for item in HOST_ITEMS:
        assert queue_for(function_node(item, {})) == HOST_QUEUE
    assert queue_for(function_node("make_list", {})) is None
    assert queue_for(function_node("convert_type", {})) is None


def agent_node_fails_clearly_outside_the_host_worker() -> None:
    node = AgentNode(id="ask", settings=AgentSettings(role="decision"))
    record = asyncio.run(execute_node("r", node, {}, 1))
    assert record.status == "failed"
    assert record.error == "Node ask: Agent nodes run only in the flow host worker."


def code_node_refuses_to_run_outside_the_host_worker(tmp_path: Path) -> None:
    store = FlowStore(f"sqlite:///{tmp_path}/flow.sqlite")
    store.create_tables()
    install_store(store)
    node = code_workflow("w", "code:inline", {"code": DOUBLE}, DOUBLE).nodes[1]
    record = asyncio.run(execute_node("r", node, {"a": 1}, 1))
    assert record.status == "failed"
    assert record.error == "Node code: Code nodes run only in the flow host worker."
    store.close()


def file_write_refuses_outside_the_host_worker() -> None:
    record = run_item("write_file", {}, {"path": "a", "content": "c"})
    assert record.error == "Node n1: The item write_file runs only in the flow host worker."
