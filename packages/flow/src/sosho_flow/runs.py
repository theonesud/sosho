import asyncio
from uuid import uuid4

from dbos import DBOS, SetWorkflowID, WorkflowHandleAsync
from pydantic import JsonValue

from sosho_flow import runtime
from sosho_flow.check import check_workflow
from sosho_flow.errors import ConflictError
from sosho_flow.fit import fit_inputs, input_ports
from sosho_flow.model import HumanNode, StartNode, Workflow
from sosho_flow.node_run import node_run_id
from sosho_flow.queues import queue_for, start_on
from sosho_flow.records import HumanRequest, NodeRunRecord, Refusal, RerunStarted, RunDetail
from sosho_flow.resolver import Resolver
from sosho_flow.run_payload import RunPayload
from sosho_flow.runner import RerunPayload, rerun_workflow, run_workflow

ACTIVE_STATUSES = ["PENDING", "ENQUEUED"]
REQUEST_WAIT_ATTEMPTS = 250
REQUEST_WAIT_SECONDS = 0.02


def _checked(workflow: Workflow, resolver: Resolver) -> Refusal | None:
    problems = check_workflow(workflow, resolver)
    if problems:
        return Refusal("The workflow has problems. Fix them first.", problems=problems)
    return None


async def start_run(
    workflow: Workflow,
    version: int,
    inputs: dict[str, JsonValue],
    resolver: Resolver,
    run_id: str | None = None,
) -> str | Refusal:
    refusal = _checked(workflow, resolver)
    if refusal is not None:
        return refusal
    start = next(node for node in workflow.nodes if isinstance(node, StartNode))
    fitted, bad = fit_inputs(input_ports(start), inputs)
    if bad:
        return Refusal("The run inputs do not fit the Start inputs.", inputs=bad)
    chosen = run_id or uuid4().hex
    payload = RunPayload(workflow=workflow, version=version, inputs=fitted)
    with SetWorkflowID(chosen):
        await DBOS.start_workflow_async(run_workflow, payload.model_dump(mode="json"))
    return chosen


async def read_run(run_id: str) -> RunDetail | None:
    return await asyncio.to_thread(runtime.current().read_run, run_id)


async def wait_run(run_id: str) -> RunDetail:
    handle: WorkflowHandleAsync[dict[str, JsonValue]] = await DBOS.retrieve_workflow_async(run_id)
    await handle.get_result()
    detail = await read_run(run_id)
    if detail is None:
        raise LookupError(f"Run {run_id} has no record.")
    return detail


def _latest(detail: RunDetail, node_id: str) -> NodeRunRecord | None:
    runs = [r for r in detail.history if r.node_id == node_id and r.status != "not_run"]
    return max(runs, key=lambda r: r.attempt, default=None)


async def _await_request(request_id: str) -> HumanRequest | Refusal:
    for _ in range(REQUEST_WAIT_ATTEMPTS):
        found = await asyncio.to_thread(runtime.current().read_request, request_id)
        if found is not None:
            return found
        await asyncio.sleep(REQUEST_WAIT_SECONDS)
    return Refusal(f"The request {request_id} did not open in time.")


async def rerun_node(
    workflow: Workflow, run_id: str, node_id: str, resolver: Resolver
) -> RerunStarted | HumanRequest | Refusal:
    refusal = _checked(workflow, resolver)
    if refusal is not None:
        return refusal
    detail = await read_run(run_id)
    node = next((n for n in workflow.nodes if n.id == node_id), None)
    if detail is None or node is None:
        return Refusal(f"Run {run_id} or node {node_id} was not found.")
    if detail.run.status == "running":
        return Refusal(f"Run {run_id} is still running. Wait until it finishes.")
    if await active_reruns(run_id, node_id):
        raise ConflictError(f"Node {node_id} of run {run_id} already has a rerun in progress.")
    last = _latest(detail, node_id)
    if last is None:
        return Refusal(f"Node {node_id} has no stored input values in run {run_id}.")
    fitted, bad = fit_inputs(input_ports(node), last.inputs)
    if bad:
        return Refusal(f"The stored values do not fit the inputs of node {node_id}.", inputs=bad)
    attempt = max(r.attempt for r in detail.history if r.node_id == node_id) + 1
    payload = RerunPayload(run_id=run_id, node=node, inputs=fitted, attempt=attempt)
    return await _start_rerun(payload)


async def _start_rerun(payload: RerunPayload) -> RerunStarted | HumanRequest | Refusal:
    node, run_id, attempt = payload.node, payload.run_id, payload.attempt
    with SetWorkflowID(f"{run_id}:{node.id}:rerun:{attempt}"):
        await start_on(rerun_workflow, payload.model_dump(mode="json"), queue_for(node))
    if isinstance(node, HumanNode):
        return await _await_request(node_run_id(run_id, node.id, attempt))
    return RerunStarted(node_run_id=node_run_id(run_id, node.id, attempt), attempt=attempt)


async def active_reruns(run_id: str, node_id: str | None = None) -> bool:
    prefix = f"{run_id}:{node_id}:rerun:" if node_id else f"{run_id}:"
    found = await DBOS.list_workflows_async(
        workflow_id_prefix=prefix,
        name="flow_rerun",
        status=ACTIVE_STATUSES,
        load_input=False,
        load_output=False,
        limit=1,
    )
    return len(found) > 0
