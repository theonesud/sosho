import asyncio
from datetime import datetime
from typing import Literal

from dbos import DBOS, StepOptions
from pydantic import BaseModel, JsonValue

from sosho_flow import runtime
from sosho_flow.errors import NotInWorkflowError
from sosho_flow.fit import fit_inputs, fit_outputs, input_ports
from sosho_flow.model import HumanNode
from sosho_flow.node_context import NodeContext
from sosho_flow.node_run import node_run_id, problem_text, utc_now
from sosho_flow.records import HumanRequest, NodeRunRecord, NodeStatus, RequestField
from sosho_flow.render import render_text

HUMAN_TOPIC = "human_reply"
RECV_SECONDS = 86_400.0
REJECTED = "Rejected by person"
CANCELLED = "Run stopped by person"


class Reply(BaseModel):
    action: Literal["reply", "reject", "cancel"]
    values: dict[str, JsonValue] = {}


def build_request(
    node: HumanNode,
    context: NodeContext,
    workflow_id: str,
    dbos_id: str,
    inputs: dict[str, JsonValue],
) -> HumanRequest:
    settings = node.settings
    fields = [
        RequestField(
            name=field.name,
            type=field.type,
            value=inputs.get(field.prefill) if field.prefill else None,
        )
        for field in settings.fields
    ]
    return HumanRequest(
        id=node_run_id(context.run_id, node.id, context.attempt),
        workflow_id=workflow_id,
        dbos_id=dbos_id,
        run_id=context.run_id,
        node_id=node.id,
        attempt=context.attempt,
        message=render_text(settings.message, inputs),
        fields=fields,
        allow_reject=settings.allow_reject,
        created_at=context.started_at,
    )


async def _open_body(
    run_id: str, node: HumanNode, values: dict[str, JsonValue], attempt: int, dbos_id: str
) -> dict[str, JsonValue]:
    started = utc_now()
    inputs, bad = fit_inputs(input_ports(node), values)
    if bad:
        error = problem_text(node, "input", bad)
        return {
            "error": error,
            "inputs": values,
            "started_at": started.isoformat(),
            "stopped": False,
        }
    store = runtime.current()
    opened: dict[str, JsonValue] = {
        "error": None,
        "inputs": inputs,
        "started_at": started.isoformat(),
        "stopped": False,
    }
    if await asyncio.to_thread(store.is_stopping, run_id):
        return {**opened, "stopped": True}
    workflow_id = await asyncio.to_thread(store.run_workflow_id, run_id)
    request = build_request(
        node,
        NodeContext(run_id, node.id, attempt, started),
        workflow_id or "",
        dbos_id,
        inputs,
    )
    await asyncio.to_thread(store.open_request, request)
    if await asyncio.to_thread(store.is_stopping, run_id):
        claimed = await asyncio.to_thread(
            store.answer_request, request.id, "cancelled", {}, utc_now()
        )
        opened["stopped"] = claimed
    return opened


async def _close_body(
    run_id: str,
    node: HumanNode,
    opened: dict[str, JsonValue],
    reply: dict[str, JsonValue] | None,
    attempt: int,
) -> dict[str, JsonValue]:
    error = opened["error"]
    inputs = opened["inputs"]
    started = datetime.fromisoformat(str(opened["started_at"]))
    status: NodeStatus = "failed"
    outputs: dict[str, JsonValue] = {}
    if error is None and opened.get("stopped") is True:
        status, error = "not_run", CANCELLED
    elif error is None and reply is not None:
        answer = Reply.model_validate(reply)
        if answer.action == "cancel":
            status, error = "not_run", CANCELLED
        elif answer.action == "reject":
            status, error = "stopped", REJECTED
        else:
            outputs, bad = fit_outputs(node.outputs, answer.values)
            if bad:
                outputs, error = {}, problem_text(node, "output", bad)
            else:
                status = "done"
    record = NodeRunRecord(
        id=node_run_id(run_id, node.id, attempt),
        run_id=run_id,
        node_id=node.id,
        attempt=attempt,
        status=status,
        inputs=inputs if isinstance(inputs, dict) else {},
        outputs=outputs,
        error=str(error) if error is not None else None,
        started_at=started,
        finished_at=utc_now(),
    )
    await asyncio.to_thread(runtime.current().save_node_run, record)
    return record.model_dump(mode="json")


ACTIONS: dict[str, Literal["reply", "reject", "cancel"]] = {
    "replied": "reply",
    "rejected": "reject",
    "cancelled": "cancel",
}


def reply_of(request: HumanRequest) -> Reply:
    return Reply(action=ACTIONS[request.status], values=request.values)


async def deliver(request: HumanRequest) -> None:
    await DBOS.send_async(
        request.dbos_id,
        reply_of(request).model_dump(mode="json"),
        HUMAN_TOPIC,
        idempotency_key=request.id,
    )


async def repair_replies(run_id: str | None = None) -> int:
    store = runtime.current()
    found = await asyncio.to_thread(store.unfinished_answers, run_id)
    for request in found:
        await deliver(request)
    return len(found)


async def _next_reply() -> dict[str, JsonValue]:
    raw = None
    while raw is None:
        raw = await DBOS.recv_async(HUMAN_TOPIC, timeout_seconds=RECV_SECONDS)
    reply: dict[str, JsonValue] = Reply.model_validate(raw).model_dump(mode="json")
    return reply


async def human_node(
    run_id: str, node: HumanNode, values: dict[str, JsonValue], attempt: int
) -> dict[str, JsonValue]:
    dbos_id = DBOS.workflow_id
    if dbos_id is None:
        raise NotInWorkflowError("a Human node must run inside a DBOS workflow")
    opened = await DBOS.run_step_async(
        StepOptions(name=f"human_open:{node.id}"),
        _open_body,
        run_id,
        node,
        values,
        attempt,
        dbos_id,
    )
    waits = opened["error"] is None and opened["stopped"] is False
    reply = await _next_reply() if waits else None
    return await DBOS.run_step_async(
        StepOptions(name=f"human_close:{node.id}"),
        _close_body,
        run_id,
        node,
        opened,
        reply,
        attempt,
    )
