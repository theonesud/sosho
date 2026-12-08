import asyncio
from collections.abc import Callable, Coroutine
from contextlib import suppress
from datetime import datetime
from typing import Any

from dbos import DBOS, SetWorkflowID
from pydantic import JsonValue

from backend.common.clock import utc_now
from backend.database.workflow.records import NodeRunRecord, NodeStatus, RunDetail, StopReason
from backend.packages.workflow.domain.check import check_workflow
from backend.packages.workflow.domain.errors import NotInWorkflowError
from backend.packages.workflow.domain.fit import fit_inputs, fit_outputs, input_ports
from backend.packages.workflow.domain.load import fill_ports
from backend.packages.workflow.domain.nodes import WorkflowNode
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.ids import node_run_id, sub_run_id
from backend.packages.workflow.engine.messages import step
from backend.packages.workflow.engine.outcomes import CANCELLED, problem_text
from backend.packages.workflow.engine.payloads import RunPayload
from backend.packages.workflow.engine.resolvers import resolver_for

RunFunction = Callable[[dict[str, JsonValue]], Coroutine[Any, Any, dict[str, JsonValue]]]


_starters: list[RunFunction] = []


def use_starter(function: RunFunction) -> None:
    _starters.clear()
    _starters.append(function)


async def _open_body(
    run_id: str, node: WorkflowNode, values: dict[str, JsonValue], attempt: int
) -> dict[str, JsonValue]:
    started = utc_now()
    sub_id = sub_run_id(run_id, node.id, attempt)
    store = engine_context.current().store
    await asyncio.to_thread(store.mark_node_running, run_id, node.id, attempt, started, sub_id)
    opened: dict[str, JsonValue] = {
        "error": None,
        "inputs": values,
        "started_at": started.isoformat(),
        "sub_run_id": sub_id,
        "payload": None,
    }
    inputs, bad = fit_inputs(input_ports(node), values)
    if bad:
        return {**opened, "error": problem_text(node, "input", bad)}
    settings = node.settings
    pinned = "the latest version" if settings.version is None else f"version {settings.version}"
    where = f"workflow {settings.workflow_id} {pinned}"
    found = await asyncio.to_thread(
        engine_context.current().workflows.get_version, settings.workflow_id, settings.version
    )
    if found is None:
        return {**opened, "error": f"Node {node.id}: {where} was not found.", "inputs": inputs}
    resolver = await resolver_for(found.workflow)
    workflow = fill_ports(found.workflow, resolver)
    problems = check_workflow(workflow, resolver).problems
    if problems:
        text = "; ".join(f"{p.code}: {p.message}" for p in problems)
        return {
            **opened,
            "error": f"Node {node.id}: {where} has problems. {text}",
            "inputs": inputs,
        }
    payload = RunPayload(
        workflow=workflow,
        version=found.version,
        inputs=inputs,
        parent_run_id=run_id,
        parent_node_id=node.id,
    )
    return {**opened, "inputs": inputs, "payload": payload.model_dump(mode="json")}


def _outcome(
    node: WorkflowNode, detail: RunDetail
) -> tuple[NodeStatus, dict[str, JsonValue], str | None, StopReason | None]:
    run = detail.run
    where = f"workflow {node.settings.workflow_id}"
    if run.status == "done":
        outputs, bad = fit_outputs(node.outputs, run.outputs)
        if bad:
            return "failed", {}, problem_text(node, "output", bad), None
        return "done", outputs, None, None
    if run.status == "stopped":
        if any(r.status == "stopped" for r in detail.node_runs):
            text = f"Node {node.id}: {where} was stopped by a person."
            return "stopped", {}, text, StopReason.PERSON_REJECTED
        return "not_run", {}, CANCELLED, StopReason.RUN_STOPPING
    if run.status == "failed":
        inner = f" in node {run.failed_node}" if run.failed_node else ""
        text = f"Node {node.id}: {where} failed{inner}. {run.error or ''}".rstrip()
        return "failed", {}, text, None
    return "failed", {}, f"Node {node.id}: {where} did not finish.", None


async def _close_body(
    run_id: str, node: WorkflowNode, opened: dict[str, JsonValue], attempt: int
) -> dict[str, JsonValue]:
    sub_id = str(opened["sub_run_id"])
    inputs = opened["inputs"]
    status: NodeStatus = "failed"
    outputs: dict[str, JsonValue] = {}
    error = opened["error"]
    reason: StopReason | None = None
    if error is None:
        detail = await asyncio.to_thread(engine_context.current().store.read_run, sub_id)
        if detail is None:
            error = f"Node {node.id}: the sub-run {sub_id} has no record."
        else:
            status, outputs, error, reason = _outcome(node, detail)
    record = NodeRunRecord(
        id=node_run_id(run_id, node.id, attempt),
        run_id=run_id,
        node_id=node.id,
        attempt=attempt,
        status=status,
        inputs=inputs if isinstance(inputs, dict) else {},
        outputs=outputs,
        error=None if error is None else str(error),
        reason=reason,
        sub_run_id=sub_id,
        started_at=datetime.fromisoformat(str(opened["started_at"])),
        finished_at=utc_now(),
    )
    await asyncio.to_thread(engine_context.current().store.save_node_run, record)
    return record.model_dump(mode="json")


async def run(
    run_id: str, node: WorkflowNode, values: dict[str, JsonValue], attempt: int
) -> dict[str, JsonValue]:
    if DBOS.workflow_id is None:
        raise NotInWorkflowError("a Workflow node must run inside a DBOS workflow")
    opened = await DBOS.run_step_async(
        step(f"sub_open:{node.id}"), _open_body, run_id, node, values, attempt
    )
    payload = opened["payload"]
    if isinstance(payload, dict):
        if not _starters:
            raise NotInWorkflowError("the run workflow is not registered")
        with SetWorkflowID(str(opened["sub_run_id"])):
            handle = await DBOS.start_workflow_async(_starters[0], payload)
        with suppress(Exception):
            await handle.get_result()
    return await DBOS.run_step_async(
        step(f"sub_close:{node.id}"), _close_body, run_id, node, opened, attempt
    )
