import asyncio

from dbos import DBOS, StepOptions
from pydantic import BaseModel, JsonValue, TypeAdapter

from sosho_flow import runtime
from sosho_flow.errors import NotInWorkflowError
from sosho_flow.model import EndNode, Node, StartNode, Workflow
from sosho_flow.node_run import execute_node, node_run_id, utc_now
from sosho_flow.records import NodeRunRecord, RunRecord, RunSummary
from sosho_flow.schedule import bind_inputs, blocked_nodes, ready_nodes

NODE = TypeAdapter[Node](Node)


class RunPayload(BaseModel):
    workflow: Workflow
    version: int
    inputs: dict[str, JsonValue]


class RerunPayload(BaseModel):
    run_id: str
    node: Node
    inputs: dict[str, JsonValue]
    attempt: int


async def _node_body(
    run_id: str, node: dict[str, JsonValue], values: dict[str, JsonValue], attempt: int
) -> dict[str, JsonValue]:
    record = await execute_node(run_id, NODE.validate_python(node), values, attempt)
    await asyncio.to_thread(runtime.current().save_node_run, record)
    return record.model_dump(mode="json")


async def _skip_body(run_id: str, node_id: str, cause: str) -> dict[str, JsonValue]:
    now = utc_now()
    record = NodeRunRecord(
        id=node_run_id(run_id, node_id, 1),
        run_id=run_id,
        node_id=node_id,
        attempt=1,
        status="not_run",
        error=f"Node {node_id} did not run because node {cause} did not finish.",
        started_at=now,
        finished_at=now,
    )
    await asyncio.to_thread(runtime.current().save_node_run, record)
    return record.model_dump(mode="json")


async def _begin_body(
    run_id: str, workflow_id: str, version: int, inputs: dict[str, JsonValue]
) -> None:
    record = RunRecord(
        id=run_id,
        workflow_id=workflow_id,
        version=version,
        status="running",
        inputs=inputs,
        started_at=utc_now(),
    )
    await asyncio.to_thread(runtime.current().begin_run, record)


async def _finish_body(run_id: str, summary: dict[str, JsonValue]) -> None:
    parsed = RunSummary.model_validate(summary)
    await asyncio.to_thread(runtime.current().finish_run, run_id, parsed, utc_now())


def _step(name: str) -> StepOptions:
    return StepOptions(name=name)


async def _wave(
    run_id: str,
    job: RunPayload,
    ready: list[Node],
    produced: dict[str, dict[str, JsonValue]],
) -> list[NodeRunRecord]:
    tasks: list[asyncio.Task[dict[str, JsonValue]]] = []
    for node in ready:
        values = (
            job.inputs if isinstance(node, StartNode) else bind_inputs(job.workflow, node, produced)
        )
        step = DBOS.run_step_async(
            _step(f"node:{node.id}"), _node_body, run_id, node.model_dump(mode="json"), values, 1
        )
        tasks.append(asyncio.create_task(step))
    return [NodeRunRecord.model_validate(raw) for raw in await asyncio.gather(*tasks)]


async def _drive(run_id: str, job: RunPayload) -> dict[str, NodeRunRecord]:
    workflow = job.workflow
    records: dict[str, NodeRunRecord] = {}
    statuses: dict[str, str] = {}
    produced: dict[str, dict[str, JsonValue]] = {}
    while True:
        blocked = blocked_nodes(workflow, statuses)
        for node_id, cause in blocked:
            raw = await DBOS.run_step_async(
                _step(f"skip:{node_id}"), _skip_body, run_id, node_id, cause
            )
            records[node_id] = NodeRunRecord.model_validate(raw)
            statuses[node_id] = "not_run"
        ready = ready_nodes(workflow, statuses)
        if not blocked and not ready:
            return records
        for record in await _wave(run_id, job, ready, produced):
            records[record.node_id] = record
            statuses[record.node_id] = record.status
            if record.status == "done":
                produced[record.node_id] = record.outputs


def _summary(job: RunPayload, records: dict[str, NodeRunRecord]) -> RunSummary:
    nodes = job.workflow.nodes
    failed = [r for n in nodes if (r := records.get(n.id)) and r.status == "failed"]
    if failed:
        return RunSummary(status="failed", error=failed[0].error, failed_node=failed[0].node_id)
    ends = [r for n in nodes if isinstance(n, EndNode) and (r := records.get(n.id))]
    return RunSummary(status="done", outputs=ends[0].inputs if ends else {})


async def _finish(run_id: str, summary: RunSummary) -> None:
    await DBOS.run_step_async(
        _step("run_finish"), _finish_body, run_id, summary.model_dump(mode="json")
    )


@DBOS.workflow(name="flow_run")
async def run_workflow(payload: dict[str, JsonValue]) -> dict[str, JsonValue]:
    job = RunPayload.model_validate(payload)
    run_id = DBOS.workflow_id
    if run_id is None:
        raise NotInWorkflowError("a run must execute inside a DBOS workflow")
    await DBOS.run_step_async(
        _step("run_begin"), _begin_body, run_id, job.workflow.id, job.version, job.inputs
    )
    try:
        summary = _summary(job, await _drive(run_id, job))
    except Exception as error:
        await _finish(run_id, RunSummary(status="failed", error=str(error)))
        raise
    await _finish(run_id, summary)
    return summary.model_dump(mode="json")


@DBOS.workflow(name="flow_rerun")
async def rerun_workflow(payload: dict[str, JsonValue]) -> dict[str, JsonValue]:
    job = RerunPayload.model_validate(payload)
    return await DBOS.run_step_async(
        _step(f"node:{job.node.id}"),
        _node_body,
        job.run_id,
        job.node.model_dump(mode="json"),
        job.inputs,
        job.attempt,
    )
