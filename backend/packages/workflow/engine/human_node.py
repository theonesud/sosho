import asyncio
from datetime import datetime

from dbos import DBOS
from pydantic import JsonValue

from backend.common.clock import utc_now
from backend.database.workflow.records import (
    HumanRequest,
    NodeRunRecord,
    NodeStatus,
    RequestField,
    StopReason,
)
from backend.packages.workflow.domain.errors import NotInWorkflowError
from backend.packages.workflow.domain.fit import fit_inputs, fit_outputs, input_ports
from backend.packages.workflow.domain.nodes import HumanNode
from backend.packages.workflow.domain.template import render_text
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.human_reply import Reply
from backend.packages.workflow.engine.ids import node_run_id
from backend.packages.workflow.engine.messages import HUMAN_TOPIC, receive, step
from backend.packages.workflow.engine.node_context import NodeContext
from backend.packages.workflow.engine.outcomes import CANCELLED, REJECTED, problem_text


def build_request(
    node: HumanNode,
    context: NodeContext,
    workflow_id: str,
    dbos_id: str,
    inputs: dict[str, JsonValue],
) -> HumanRequest:
    settings = node.settings
    asked = {question.name for question in settings.questions}
    fields = [
        RequestField(
            name=port.name,
            type=port.type.model_dump(mode="json"),
            value=None if port.name in asked else inputs.get(port.name),
        )
        for port in node.outputs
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
    store = engine_context.current().store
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
    reason: StopReason | None = None
    outputs: dict[str, JsonValue] = {}
    if error is None and opened.get("stopped") is True:
        status, error, reason = "not_run", CANCELLED, StopReason.RUN_STOPPING
    elif error is None and reply is not None:
        answer = Reply.model_validate(reply)
        if answer.action == "cancel":
            status, error, reason = "not_run", CANCELLED, StopReason.RUN_STOPPING
        elif answer.action == "reject":
            status, error, reason = "stopped", REJECTED, StopReason.PERSON_REJECTED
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
        reason=reason,
        started_at=started,
        finished_at=utc_now(),
    )
    await asyncio.to_thread(engine_context.current().store.save_node_run, record)
    return record.model_dump(mode="json")


async def _next_reply() -> dict[str, JsonValue]:
    raw = await receive(HUMAN_TOPIC)
    reply: dict[str, JsonValue] = Reply.model_validate(raw).model_dump(mode="json")
    return reply


async def run(
    run_id: str, node: HumanNode, values: dict[str, JsonValue], attempt: int
) -> dict[str, JsonValue]:
    dbos_id = DBOS.workflow_id
    if dbos_id is None:
        raise NotInWorkflowError("a Human node must run inside a DBOS workflow")
    opened = await DBOS.run_step_async(
        step(f"human_open:{node.id}"),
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
        step(f"human_close:{node.id}"),
        _close_body,
        run_id,
        node,
        opened,
        reply,
        attempt,
    )
