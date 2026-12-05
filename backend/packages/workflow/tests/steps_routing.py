import asyncio
from pathlib import Path

import pytest
from agent_fixtures import FIELDS, agent
from capability_support import run_item
from code_support import code_workflow
from dbos import DBOS
from pydantic import JsonValue
from runner_support import convert, end_node, install_store, start_node, workflow_runtime

from backend.database.workflow.store import WorkflowStore
from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.domain.nodes import (
    AgentNode,
    AgentSettings,
    FunctionNode,
    FunctionSettings,
)
from backend.packages.workflow.engine.dbos_admin import forget_dbos_rows
from backend.packages.workflow.engine.executors import engine_executors
from backend.packages.workflow.engine.routing import HOST_QUEUE, queue_for, start_on
from backend.packages.workflow.engine.step import execute_node
from backend.packages.workflow.library.registry import HOST_SPECS

Payload = dict[str, JsonValue]

DOUBLE = "def f(a: int) -> int:\n    return a * 2\n"


def function_node(item: str, settings: dict[str, object]) -> FunctionNode:
    return FunctionNode(
        id="c", settings=FunctionSettings.model_validate({"item": item, "settings": settings})
    )


def agent_nodes_use_the_host_queue_and_start_end_convert_nodes_use_none() -> None:
    assert queue_for(agent("main", [])) == HOST_QUEUE == "workflow_host"
    assert queue_for(agent("decision", FIELDS)) == HOST_QUEUE
    others = [start_node(), end_node(), convert("c", "number", "text")]
    assert [queue_for(node) for node in others] == [None, None, None]


def code_nodes_and_capability_items_use_the_host_queue() -> None:
    assert queue_for(function_node("code:inline", {"code": "x"})) == HOST_QUEUE
    assert queue_for(function_node("code:demo", {"version": 1})) == HOST_QUEUE
    assert HOST_SPECS
    for item in HOST_SPECS:
        assert queue_for(function_node(item, {})) == HOST_QUEUE
    assert queue_for(function_node("make_list", {})) is None
    assert queue_for(function_node("convert_type", {})) is None


def agent_node_fails_clearly_outside_the_host_worker(tmp_path: Path) -> None:
    store = WorkflowStore(f"sqlite:///{tmp_path}/agent.sqlite")
    store.create_tables()
    install_store(store)
    node = AgentNode(id="ask", settings=AgentSettings(role="decision"))
    record = asyncio.run(execute_node("r", node, {}, 1))
    assert record.status == "failed"
    assert record.error == "Node ask: Agent nodes run only in the workflow host worker."
    store.close()


def code_node_refuses_to_run_outside_the_host_worker(tmp_path: Path) -> None:
    store = WorkflowStore(f"sqlite:///{tmp_path}/workflow.sqlite")
    store.create_tables()
    install_store(store)
    node = code_workflow("w", "code:inline", {"code": DOUBLE}, DOUBLE).nodes[1]
    record = asyncio.run(execute_node("r", node, {"a": 1}, 1))
    assert record.status == "failed"
    assert record.error == "Node code: Code nodes run only in the workflow host worker."
    store.close()


def file_write_refuses_outside_the_host_worker() -> None:
    record = run_item("write_file", {}, {"path": "a", "content": "c"})
    assert record.error == "Node n1: The item write_file runs only in the workflow host worker."


def engine_refuses_a_code_item_and_a_host_only_library_item_with_exact_messages() -> None:
    run = engine_executors()["function"].run
    code = function_node("code:inline", {"code": DOUBLE})
    with pytest.raises(NodeError) as refused_code:
        asyncio.run(run(code, {}))
    assert str(refused_code.value) == "Code nodes run only in the workflow host worker."
    host_only = function_node("write_file", {})
    with pytest.raises(NodeError) as refused_item:
        asyncio.run(run(host_only, {}))
    assert str(refused_item.value) == "The item write_file runs only in the workflow host worker."


@DBOS.workflow(name="routing_probe")
async def routing_probe(payload: Payload) -> Payload:
    return payload


async def _enqueue(tmp_path: Path) -> None:
    payload: Payload = {"value": 7}
    async with workflow_runtime(tmp_path, listen_host=True):
        with pytest.raises(NodeError) as missing:
            await start_on(routing_probe, payload, "not_a_queue")
        assert str(missing.value) == "The queue not_a_queue is not registered."
        handle = await start_on(routing_probe, payload, HOST_QUEUE)
        try:
            assert await handle.get_result() == payload
            assert (await handle.get_status()).queue_name == HOST_QUEUE
        finally:
            await forget_dbos_rows([handle.get_workflow_id()])


def enqueue_refuses_an_unregistered_queue_and_runs_on_the_registered_queue(
    tmp_path: Path,
) -> None:
    asyncio.run(_enqueue(tmp_path))
