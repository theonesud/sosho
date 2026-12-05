import asyncio
import hashlib
from collections.abc import Callable, Coroutine
from contextlib import suppress
from datetime import datetime
from typing import Any

from dbos import DBOS, SetWorkflowID, StepOptions
from pydantic import JsonValue

from sosho_flow import runtime, service
from sosho_flow.check import check_workflow
from sosho_flow.checks import resolver_for
from sosho_flow.errors import NotInWorkflowError
from sosho_flow.fit import fit_inputs, fit_outputs, input_ports
from sosho_flow.human import CANCELLED
from sosho_flow.model import WorkflowNode
from sosho_flow.node_run import node_run_id, problem_text, utc_now
from sosho_flow.records import NodeRunRecord, NodeStatus, RunDetail
from sosho_flow.run_payload import RunPayload

RunFunction = Callable[[dict[str, JsonValue]], Coroutine[Any, Any, dict[str, JsonValue]]]


def sub_run_id(run_id: str, node_id: str, attempt: int) -> str:
    digest = hashlib.sha256(f"{run_id}:{node_id}:{attempt}".encode()).hexdigest()
    return f"sub-{digest[:32]}"


async def _open_body(
    run_id: str, node: WorkflowNode, values: dict[str, JsonValue], attempt: int
) -> dict[str, JsonValue]:
    started = utc_now()
    sub_id = sub_run_id(run_id, node.id, attempt)
    store = runtime.current()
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
    where = f"workflow {settings.workflow_id} version {settings.version}"
    found = await asyncio.to_thread(
        service.current().workflows.get_version, settings.workflow_id, settings.version
    )
    if found is None:
        return {**opened, "error": f"Node {node.id}: {where} was not found.", "inputs": inputs}
    resolver = await resolver_for(found.workflow)
    problems = check_workflow(found.workflow, resolver)
    if problems:
        text = "; ".join(f"{p.code}: {p.message}" for p in problems)
        return {
            **opened,
            "error": f"Node {node.id}: {where} has problems. {text}",
            "inputs": inputs,
        }
    payload = RunPayload(
        workflow=found.workflow,
        version=found.version,
        inputs=inputs,
        parent_run_id=run_id,
        parent_node_id=node.id,
    )
    return {**opened, "inputs": inputs, "payload": payload.model_dump(mode="json")}


def _outcome(
    node: WorkflowNode, detail: RunDetail
) -> tuple[NodeStatus, dict[str, JsonValue], str | None]:
    run = detail.run
    where = f"workflow {node.settings.workflow_id}"
    if run.status == "done":
        outputs, bad = fit_outputs(node.outputs, run.outputs)
        if bad:
            return "failed", {}, problem_text(node, "output", bad)
        return "done", outputs, None
    if run.status == "stopped":
        if any(r.status == "stopped" for r in detail.node_runs):
            return "stopped", {}, f"Node {node.id}: {where} was stopped by a person."
        return "not_run", {}, CANCELLED
    if run.status == "failed":
        inner = f" in node {run.failed_node}" if run.failed_node else ""
        return "failed", {}, f"Node {node.id}: {where} failed{inner}. {run.error or ''}".rstrip()
    return "failed", {}, f"Node {node.id}: {where} did not finish."


async def _close_body(
    run_id: str, node: WorkflowNode, opened: dict[str, JsonValue], attempt: int
) -> dict[str, JsonValue]:
    sub_id = str(opened["sub_run_id"])
    inputs = opened["inputs"]
    status: NodeStatus = "failed"
    outputs: dict[str, JsonValue] = {}
    error = opened["error"]
    if error is None:
        detail = await asyncio.to_thread(runtime.current().read_run, sub_id)
        if detail is None:
            error = f"Node {node.id}: the sub-run {sub_id} has no record."
        else:
            status, outputs, error = _outcome(node, detail)
    record = NodeRunRecord(
        id=node_run_id(run_id, node.id, attempt),
        run_id=run_id,
        node_id=node.id,
        attempt=attempt,
        status=status,
        inputs=inputs if isinstance(inputs, dict) else {},
        outputs=outputs,
        error=None if error is None else str(error),
        sub_run_id=sub_id,
        started_at=datetime.fromisoformat(str(opened["started_at"])),
        finished_at=utc_now(),
    )
    await asyncio.to_thread(runtime.current().save_node_run, record)
    return record.model_dump(mode="json")


async def workflow_node(
    run_id: str,
    node: WorkflowNode,
    values: dict[str, JsonValue],
    attempt: int,
    run_function: RunFunction,
) -> dict[str, JsonValue]:
    if DBOS.workflow_id is None:
        raise NotInWorkflowError("a Workflow node must run inside a DBOS workflow")
    opened = await DBOS.run_step_async(
        StepOptions(name=f"sub_open:{node.id}"), _open_body, run_id, node, values, attempt
    )
    payload = opened["payload"]
    if isinstance(payload, dict):
        with SetWorkflowID(str(opened["sub_run_id"])):
            handle = await DBOS.start_workflow_async(run_function, payload)
        with suppress(Exception):
            await handle.get_result()
    return await DBOS.run_step_async(
        StepOptions(name=f"sub_close:{node.id}"), _close_body, run_id, node, opened, attempt
    )
