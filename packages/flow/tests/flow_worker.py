import asyncio
import os
import sys
from pathlib import Path

from dbos import DBOS, WorkflowHandleAsync
from pydantic import JsonValue
from runner_support import (
    RESOLVER,
    agent_workflow,
    failing_workflow,
    flow_runtime,
    main_workflow,
    optional_start_workflow,
    parallel_workflow,
)
from sosho_flow import (
    EXECUTORS,
    Executor,
    Node,
    NodeRunRecord,
    Refusal,
    RerunStarted,
    RunDetail,
    node_context,
    read_run,
    rerun_node,
    start_run,
    wait_run,
)
from sosho_flow.config import HOST_QUEUE
from sosho_flow.node_run import node_run_id
from sosho_flow.records import Usage

RUN_INPUTS: dict[str, JsonValue] = {"person": {"name": "Ada", "age": 36}, "topic": "tea"}


class Rendezvous:
    def __init__(self, inner: Executor, names: set[str]) -> None:
        self.inner = inner
        self.names = names
        self.barrier = asyncio.Barrier(len(names))

    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        if node.id in self.names:
            await asyncio.wait_for(self.barrier.wait(), timeout=10)
            self.names.discard(node.id)
        return await self.inner.run(node, inputs)


class Gate:
    def __init__(self, inner: Executor) -> None:
        self.inner = inner
        self.opened = asyncio.Event()

    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        if node.id == "slow":
            await asyncio.wait_for(self.opened.wait(), timeout=10)
        produced = await self.inner.run(node, inputs)
        if node.id == "goer":
            self.opened.set()
        return produced


def _by_node(detail: RunDetail) -> dict[str, list[NodeRunRecord]]:
    found: dict[str, list[NodeRunRecord]] = {}
    for record in detail.node_runs:
        found.setdefault(record.node_id, []).append(record)
    return found


async def wait_attempt(run_id: str, node_id: str, attempt: int) -> NodeRunRecord:
    for _ in range(500):
        detail = await read_run(run_id)
        found = [r for r in (detail.history if detail else []) if r.node_id == node_id]
        match = [r for r in found if r.attempt == attempt]
        if match:
            return match[0]
        await asyncio.sleep(0.02)
    raise AssertionError(f"Node {node_id} attempt {attempt} did not finish.")


async def run_and_rerun(tmp_path: Path) -> None:
    workflow = main_workflow()
    async with flow_runtime(tmp_path, os.environ.get("FLOW_TEST_DB_URL")):
        EXECUTORS["function"] = Rendezvous(EXECUTORS["function"], {"pack", "conv"})
        run_id = await start_run(workflow, 3, RUN_INPUTS, RESOLVER)
        assert isinstance(run_id, str)
        detail = await wait_run(run_id)
        run, nodes = detail.run, _by_node(detail)
        assert (run.workflow_id, run.version, run.status) == ("main", 3, "done")
        assert run.inputs == {**RUN_INPUTS, "name": "world"}
        assert run.outputs == {"items": ["tea", "Hello world"], "age_text": "36"}
        assert run.error is None
        assert run.finished_at is not None
        assert run.finished_at >= run.started_at
        assert set(nodes) == {"start", "pack", "conv", "end"}
        pack = nodes["pack"][0]
        assert pack.inputs == {"item1": "tea", "item2": "Hello world", "name": "world"}
        assert pack.outputs == {"list": ["tea", "Hello world"]}
        assert nodes["conv"][0].inputs == {"value": 36}
        assert nodes["end"][0].inputs == run.outputs
        assert await read_run(run_id) == detail

        again = await rerun_node(workflow, run_id, "conv", RESOLVER)
        assert again == RerunStarted(node_run_id=f"{run_id}:conv:2", attempt=2)
        second = await wait_attempt(run_id, "conv", 2)
        assert (second.attempt, second.status, second.outputs) == (2, "done", {"result": "36"})
        after = (await read_run(run_id)) or detail
        assert [r.attempt for r in after.history if r.node_id == "conv"] == [1, 2]
        assert [r.attempt for r in after.node_runs if r.node_id == "conv"] == [2]

        refused = await rerun_node(main_workflow(narrow=True), run_id, "pack", RESOLVER)
        assert isinstance(refused, Refusal)
        assert {p.port for p in refused.inputs} == {"item2", "name"}
        unknown = await rerun_node(workflow, run_id, "ghost", RESOLVER)
        assert isinstance(unknown, Refusal)


async def failure(tmp_path: Path) -> None:
    async with flow_runtime(tmp_path):
        run_id = await start_run(failing_workflow(), 1, {"word": "abc", "num": 4}, RESOLVER)
        assert isinstance(run_id, str)
        detail = await wait_run(run_id)
        statuses = {r.node_id: r.status for r in detail.node_runs}
        assert statuses == {
            "start": "done",
            "bad": "failed",
            "good": "done",
            "after": "not_run",
            "end": "not_run",
        }
        assert (detail.run.status, detail.run.failed_node) == ("failed", "bad")
        assert detail.run.error is not None
        assert "Node bad" in detail.run.error
        assert "abc" in detail.run.error
        assert detail.run.outputs == {}
        good = next(r for r in detail.node_runs if r.node_id == "good")
        assert good.outputs == {"result": "4"}
        skipped = next(r for r in detail.node_runs if r.node_id == "after")
        assert skipped.error is not None
        assert "bad" in skipped.error


async def parallel(tmp_path: Path) -> None:
    workflow = parallel_workflow()
    async with flow_runtime(tmp_path):
        gate = Gate(EXECUTORS["function"])
        EXECUTORS["function"] = gate
        run_id = await start_run(workflow, 1, {"num": 7}, RESOLVER)
        assert isinstance(run_id, str)
        await asyncio.wait_for(gate.opened.wait(), timeout=10)
        refused = await rerun_node(workflow, run_id, "fast", RESOLVER)
        assert isinstance(refused, Refusal)
        assert "still running" in refused.reason
        detail = await wait_run(run_id)
        assert (detail.run.status, detail.run.outputs) == ("done", {"s": "7", "g": 7})
        assert {r.node_id: r.status for r in detail.node_runs}["goer"] == "done"


async def optional_start(tmp_path: Path) -> None:
    async with flow_runtime(tmp_path):
        run_id = await start_run(optional_start_workflow(), 1, {"word": "tea"}, RESOLVER)
        assert isinstance(run_id, str)
        detail = await wait_run(run_id)
        nodes = {r.node_id: r for r in detail.node_runs}
        assert (nodes["start"].status, nodes["start"].outputs) == ("done", {"word": "tea"})
        assert nodes["pack"].status == "failed"
        assert nodes["pack"].error is not None
        assert "item2: no value" in nodes["pack"].error
        assert (detail.run.status, detail.run.failed_node) == ("failed", "pack")


class FakeAgent:
    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        context = node_context.current()
        assert context is not None
        assert context.node_id == node.id
        context.usage = Usage(input_tokens=3, output_tokens=4, total_tokens=7, cost=0.5)
        return {"answer": f"about {inputs['topic']}"}


async def agent_queue(tmp_path: Path) -> None:
    async with flow_runtime(tmp_path, listen_host=True):
        EXECUTORS["agent"] = FakeAgent()
        run_id = await start_run(agent_workflow(), 1, {"topic": "tea"}, RESOLVER)
        assert isinstance(run_id, str)
        detail = await wait_run(run_id)
        assert (detail.run.status, detail.run.outputs) == ("done", {"answer": "about tea"})
        nodes = {r.node_id: r for r in detail.node_runs}
        assert nodes["writer"].usage == Usage(
            input_tokens=3, output_tokens=4, total_tokens=7, cost=0.5
        )
        assert nodes["start"].usage is None
        queues: dict[str, str | None] = {}
        for node_id in ("start", "writer", "end"):
            handle: WorkflowHandleAsync[dict[str, JsonValue]] = await DBOS.retrieve_workflow_async(
                node_run_id(run_id, node_id, 1)
            )
            queues[node_id] = (await handle.get_status()).queue_name
        assert queues == {"start": None, "writer": HOST_QUEUE, "end": None}
        again = await rerun_node(agent_workflow(), run_id, "writer", RESOLVER)
        assert again == RerunStarted(node_run_id=f"{run_id}:writer:2", attempt=2)
        second = await wait_attempt(run_id, "writer", 2)
        assert (second.attempt, second.error, second.outputs) == (2, None, {"answer": "about tea"})


SCENARIOS = {
    "agent_queue": agent_queue,
    "run_and_rerun": run_and_rerun,
    "failure": failure,
    "parallel": parallel,
    "optional_start": optional_start,
}


if __name__ == "__main__":
    asyncio.run(SCENARIOS[sys.argv[1]](Path(sys.argv[2])))
