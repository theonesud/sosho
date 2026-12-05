import asyncio

from dbos import DBOS, SetWorkflowID, StepOptions
from pydantic import BaseModel, JsonValue, TypeAdapter

from sosho_flow import runtime
from sosho_flow.errors import NotInWorkflowError
from sosho_flow.human import CANCELLED, deliver, human_node
from sosho_flow.model import EndNode, HumanNode, Node, StartNode, WorkflowNode
from sosho_flow.node_run import execute_node, node_run_id, utc_now
from sosho_flow.queues import queue_for, start_on
from sosho_flow.records import HumanRequest, NodeRunRecord, RunRecord, RunSummary
from sosho_flow.run_payload import RunPayload
from sosho_flow.schedule import bind_inputs, blocked_nodes, ready_nodes
from sosho_flow.subflow import workflow_node

NODE = TypeAdapter[Node](Node)


class RerunPayload(BaseModel):
    run_id: str
    node: Node
    inputs: dict[str, JsonValue]
    attempt: int


async def _node_body(
    run_id: str, node: dict[str, JsonValue], values: dict[str, JsonValue], attempt: int
) -> dict[str, JsonValue]:
    parsed = NODE.validate_python(node)
    await asyncio.to_thread(
        runtime.current().mark_node_running, run_id, parsed.id, attempt, utc_now()
    )
    record = await execute_node(run_id, parsed, values, attempt)
    if await asyncio.to_thread(runtime.current().run_status, run_id) != "cancelled":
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


async def _begin_body(run_id: str, job: RunPayload) -> None:
    record = RunRecord(
        id=run_id,
        workflow_id=job.workflow.id,
        version=job.version,
        status="running",
        inputs=job.inputs,
        parent_run_id=job.parent_run_id,
        parent_node_id=job.parent_node_id,
        started_at=utc_now(),
    )
    await asyncio.to_thread(runtime.current().begin_run, record)


async def _finish_body(run_id: str, summary: dict[str, JsonValue]) -> None:
    parsed = RunSummary.model_validate(summary)
    await asyncio.to_thread(runtime.current().finish_run, run_id, parsed, utc_now())


async def _cancel_body(run_id: str) -> list[dict[str, JsonValue]]:
    found = await asyncio.to_thread(runtime.current().cancel_requests, run_id, utc_now())
    return [r.model_dump(mode="json") for r in found]


async def _stop_body(run_id: str) -> None:
    await asyncio.to_thread(runtime.current().mark_stopping, run_id)


async def _cancel_waiting(run_id: str, round_no: int) -> None:
    raw = await DBOS.run_step_async(_step(f"cancel:{round_no}"), _cancel_body, run_id)
    for item in raw:
        await deliver(HumanRequest.model_validate(item))


def _step(name: str) -> StepOptions:
    return StepOptions(name=name)


DONE_TOPIC = "node_done"
RECV_SECONDS = 86_400.0
STOPPED = "stopped by person"


class NodePayload(BaseModel):
    parent_id: str
    run_id: str
    node: Node
    values: dict[str, JsonValue]
    attempt: int


@DBOS.workflow(name="flow_node")
async def node_workflow(payload: dict[str, JsonValue]) -> None:
    job = NodePayload.model_validate(payload)
    if isinstance(job.node, HumanNode):
        record = await human_node(job.run_id, job.node, job.values, job.attempt)
    elif isinstance(job.node, WorkflowNode):
        record = await workflow_node(job.run_id, job.node, job.values, job.attempt, run_workflow)
    else:
        record = await DBOS.run_step_async(
            _step(f"node:{job.node.id}"),
            _node_body,
            job.run_id,
            job.node.model_dump(mode="json"),
            job.values,
            job.attempt,
        )
    await DBOS.send_async(job.parent_id, record, topic=DONE_TOPIC)


async def _launch(
    run_id: str,
    job: RunPayload,
    node: Node,
    produced: dict[str, dict[str, JsonValue]],
) -> None:
    values = (
        job.inputs if isinstance(node, StartNode) else bind_inputs(job.workflow, node, produced)
    )
    payload = NodePayload(parent_id=run_id, run_id=run_id, node=node, values=values, attempt=1)
    with SetWorkflowID(node_run_id(run_id, node.id, 1)):
        await start_on(node_workflow, payload.model_dump(mode="json"), queue_for(node))


async def _next_record() -> NodeRunRecord:
    raw = None
    while raw is None:
        raw = await DBOS.recv_async(DONE_TOPIC, timeout_seconds=RECV_SECONDS)
    return NodeRunRecord.model_validate(raw)


async def _drive(run_id: str, job: RunPayload) -> dict[str, NodeRunRecord]:
    workflow = job.workflow
    records: dict[str, NodeRunRecord] = {}
    statuses: dict[str, str] = {}
    produced: dict[str, dict[str, JsonValue]] = {}
    running: set[str] = set()
    stopper: str | None = None
    rounds = 0
    while True:
        blocked = blocked_nodes(workflow, statuses)
        if stopper is not None and not running:
            blocked = [(n.id, stopper) for n in workflow.nodes if n.id not in statuses]
        for node_id, cause in blocked:
            raw = await DBOS.run_step_async(
                _step(f"skip:{node_id}"), _skip_body, run_id, node_id, cause
            )
            records[node_id] = NodeRunRecord.model_validate(raw)
            statuses[node_id] = "not_run"
        if stopper is None:
            for node in ready_nodes(workflow, statuses):
                if node.id not in running:
                    running.add(node.id)
                    await _launch(run_id, job, node, produced)
        if not running:
            if blocked:
                continue
            return records
        if stopper is not None:
            rounds += 1
            await _cancel_waiting(run_id, rounds)
        record = await _next_record()
        running.discard(record.node_id)
        records[record.node_id] = record
        statuses[record.node_id] = record.status
        if record.status == "stopped" and stopper is None:
            stopper = record.node_id
            await DBOS.run_step_async(_step("stop_mark"), _stop_body, run_id)
        if record.status == "done":
            produced[record.node_id] = record.outputs


def _is_stop(record: NodeRunRecord) -> bool:
    return record.status == "stopped" or (record.status == "not_run" and record.error == CANCELLED)


def _summary(job: RunPayload, records: dict[str, NodeRunRecord]) -> RunSummary:
    nodes = job.workflow.nodes
    if any(_is_stop(r) for r in records.values()):
        return RunSummary(status="stopped", error=STOPPED)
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
    await DBOS.run_step_async(_step("run_begin"), _begin_body, run_id, job)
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
    if isinstance(job.node, HumanNode):
        return await human_node(job.run_id, job.node, job.inputs, job.attempt)
    if isinstance(job.node, WorkflowNode):
        return await workflow_node(job.run_id, job.node, job.inputs, job.attempt, run_workflow)
    return await DBOS.run_step_async(
        _step(f"node:{job.node.id}"),
        _node_body,
        job.run_id,
        job.node.model_dump(mode="json"),
        job.inputs,
        job.attempt,
    )
