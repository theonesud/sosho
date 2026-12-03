import asyncio
import sys
from pathlib import Path

from pydantic import JsonValue
from runner_support import (
    RESOLVER,
    failing_workflow,
    flow_runtime,
    main_workflow,
)
from sosho_flow import (
    EXECUTORS,
    Executor,
    Node,
    NodeRunRecord,
    Refusal,
    RunDetail,
    read_run,
    rerun_node,
    start_run,
    wait_run,
)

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


def _by_node(detail: RunDetail) -> dict[str, list[NodeRunRecord]]:
    found: dict[str, list[NodeRunRecord]] = {}
    for record in detail.node_runs:
        found.setdefault(record.node_id, []).append(record)
    return found


async def run_and_rerun(tmp_path: Path) -> None:
    workflow = main_workflow()
    async with flow_runtime(tmp_path):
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
        assert isinstance(again, NodeRunRecord)
        assert (again.attempt, again.status, again.outputs) == (2, "done", {"result": "36"})
        assert [r.attempt for r in _by_node((await read_run(run_id)) or detail)["conv"]] == [1, 2]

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


SCENARIOS = {"run_and_rerun": run_and_rerun, "failure": failure}


if __name__ == "__main__":
    asyncio.run(SCENARIOS[sys.argv[1]](Path(sys.argv[2])))
