import asyncio
from typing import Literal

from dbos import DBOS, SetWorkflowID
from pydantic import Field

from backend.database.workflow.records import HumanRequest, NodeRunRecord, Record, RunDetail
from backend.packages.workflow.domain.errors import ConflictError
from backend.packages.workflow.domain.fit import fit_inputs, input_ports
from backend.packages.workflow.domain.load import fill_ports
from backend.packages.workflow.domain.nodes import HumanNode, Workflow
from backend.packages.workflow.domain.problems import Refusal
from backend.packages.workflow.domain.signatures import Resolver
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.dbos_admin import ACTIVE_STATUSES, RERUN_NAME
from backend.packages.workflow.engine.ids import node_run_id, rerun_id
from backend.packages.workflow.engine.node_workflow import rerun_workflow
from backend.packages.workflow.engine.payloads import RerunPayload
from backend.packages.workflow.engine.routing import queue_for, start_on
from backend.packages.workflow.engine.starts import check_refusal, read_run

REQUEST_WAIT_ATTEMPTS = 250
REQUEST_WAIT_SECONDS = 0.02


class RerunStarted(Record):
    node_run_id: str
    attempt: int = Field(ge=1)
    status: Literal["running"] = "running"


def _latest(detail: RunDetail, node_id: str) -> NodeRunRecord | None:
    runs = [r for r in detail.history if r.node_id == node_id and r.status != "not_run"]
    return max(runs, key=lambda r: r.attempt, default=None)


async def _await_request(request_id: str) -> HumanRequest | Refusal:
    for _ in range(REQUEST_WAIT_ATTEMPTS):
        found = await asyncio.to_thread(engine_context.current().store.read_request, request_id)
        if found is not None:
            return found
        await asyncio.sleep(REQUEST_WAIT_SECONDS)
    return Refusal(f"The request {request_id} did not open in time.")


async def rerun_node(
    workflow: Workflow, run_id: str, node_id: str, resolver: Resolver
) -> RerunStarted | HumanRequest | Refusal:
    refusal = check_refusal(workflow, resolver)
    if refusal is not None:
        return refusal
    workflow = fill_ports(workflow, resolver)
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
    with SetWorkflowID(rerun_id(run_id, node.id, attempt)):
        await start_on(rerun_workflow, payload.model_dump(mode="json"), queue_for(node))
    if isinstance(node, HumanNode):
        return await _await_request(node_run_id(run_id, node.id, attempt))
    return RerunStarted(node_run_id=node_run_id(run_id, node.id, attempt), attempt=attempt)


async def active_reruns(run_id: str, node_id: str | None = None) -> bool:
    prefix = f"{run_id}:{node_id}:rerun:" if node_id else f"{run_id}:"
    found = await DBOS.list_workflows_async(
        workflow_id_prefix=prefix,
        name=RERUN_NAME,
        status=ACTIVE_STATUSES,
        load_input=False,
        load_output=False,
        limit=1,
    )
    return len(found) > 0
