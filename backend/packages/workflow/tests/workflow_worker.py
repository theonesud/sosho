import asyncio
from pathlib import Path

from pydantic import JsonValue
from runner_support import (
    RESOLVER,
    failing_workflow,
    main_workflow,
    optional_start_workflow,
    workflow_runtime,
)

from backend.database.workflow.records import NodeRunRecord, RunDetail
from backend.database.workflow.store import WorkflowStore
from backend.packages.workflow.domain.problems import Refusal
from backend.packages.workflow.engine.dbos_admin import forget_dbos_rows
from backend.packages.workflow.engine.reruns import RerunStarted, rerun_node
from backend.packages.workflow.engine.starts import read_run, start_run, wait_run

RUN_INPUTS: dict[str, JsonValue] = {"person": {"name": "Ada", "age": 36}, "topic": "tea"}


def _by_node(detail: RunDetail) -> dict[str, list[NodeRunRecord]]:
    found: dict[str, list[NodeRunRecord]] = {}
    for record in detail.node_runs:
        found.setdefault(record.node_id, []).append(record)
    return found


async def forget(store: WorkflowStore, run_id: str) -> None:
    await forget_dbos_rows([run_id])
    await asyncio.to_thread(store.forget_runs, [run_id])


async def wait_attempt(run_id: str, node_id: str, attempt: int) -> NodeRunRecord:
    for _ in range(500):
        detail = await read_run(run_id)
        found = [r for r in (detail.history if detail else []) if r.node_id == node_id]
        match = [r for r in found if r.attempt == attempt]
        if match:
            return match[0]
        await asyncio.sleep(0.02)
    raise AssertionError(f"Node {node_id} attempt {attempt} did not finish.")


async def run_and_rerun(tmp_path: Path, url: str | None = None) -> None:
    workflow = main_workflow()
    async with workflow_runtime(tmp_path, url) as store:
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
        await forget(store, run_id)


async def failure(tmp_path: Path, url: str | None = None) -> None:
    async with workflow_runtime(tmp_path, url) as store:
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
        await forget(store, run_id)


async def optional_start(tmp_path: Path, url: str | None = None) -> None:
    async with workflow_runtime(tmp_path, url) as store:
        refused = await start_run(optional_start_workflow(), 1, {"note": "x"}, RESOLVER)
        assert isinstance(refused, Refusal)
        assert [p.port for p in refused.inputs] == ["word"]
        run_id = await start_run(optional_start_workflow(), 1, {"word": "tea"}, RESOLVER)
        assert isinstance(run_id, str)
        detail = await wait_run(run_id)
        nodes = {r.node_id: r for r in detail.node_runs}
        assert (nodes["start"].status, nodes["start"].outputs) == (
            "done",
            {"word": "tea", "note": ""},
        )
        assert nodes["pack"].outputs == {"list": ["tea", ""]}
        assert detail.run.status == "done"
        await forget(store, run_id)
