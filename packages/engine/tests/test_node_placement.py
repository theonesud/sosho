import asyncio
from collections.abc import Awaitable, Callable
from types import SimpleNamespace

import pytest
from dbos import DBOS
from pydantic import JsonValue
from sosho_engine.execution import nodes
from sosho_engine.execution.scheduler import NodeJob
from sosho_engine.spec.kinds import HumanNode, LlmNode


def _no_runtime() -> None:
    raise AssertionError("the workflow body must not read the runtime")


async def _host(job: NodeJob) -> dict[str, JsonValue]:
    return {"ran": "host"}


async def _inline(job: NodeJob) -> dict[str, JsonValue]:
    return {"ran": "inline"}


@pytest.mark.parametrize("on_host", [True, False])
def test_child_workflow_takes_its_placement_from_the_job(
    monkeypatch: pytest.MonkeyPatch, on_host: bool
) -> None:
    monkeypatch.setattr(nodes, "runtime", SimpleNamespace(current=_no_runtime))
    monkeypatch.setattr(nodes, "run_host_step", _host)
    monkeypatch.setattr(nodes, "run_inline_step", _inline)
    node = LlmNode(id="n", role="any", prompt="p")
    job = NodeJob(run_id="r", node=node, data={}, llm_left=1, on_host=on_host)
    result = asyncio.run(nodes.run_node_job(job.model_dump(mode="json")))
    assert result == {"ran": "host" if on_host else "inline"}


def test_human_wait_reads_the_clock_only_inside_steps(monkeypatch: pytest.MonkeyPatch) -> None:
    inside = {"step": False}

    async def run_step(
        options: object, fn: Callable[[float], Awaitable[float]], arg: float
    ) -> float:
        inside["step"] = True
        try:
            return await fn(arg)
        finally:
            inside["step"] = False

    def clock() -> float:
        assert inside["step"], "the clock was read in the workflow body"
        return 100.0

    async def recv(topic: str, timeout_seconds: float) -> JsonValue:
        return {"action": "approve"}

    monkeypatch.setattr(nodes, "time", SimpleNamespace(time=clock))
    monkeypatch.setattr(DBOS, "run_step_async", run_step)
    monkeypatch.setattr(DBOS, "recv_async", recv)
    node = HumanNode(id="h", prompt="p", wait_seconds=5)
    reply = asyncio.run(nodes.await_reply(node, ["approve", "reject"], {}))
    assert reply is not None
    assert reply.action == "approve"
