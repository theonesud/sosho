import asyncio

from pydantic import JsonValue

from backend.database.workflow.records import (
    NodeRunRecord,
    RunDetail,
    RunStop,
    RunTokens,
    StopCode,
    StopReason,
    Usage,
)
from backend.packages.workflow.domain.load import fill_ports
from backend.packages.workflow.domain.nodes import EndNode, Workflow
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.resolvers import resolver_for
from backend.packages.workflow.engine.run_names import (
    rename_node_run,
    rename_run_outputs,
    run_renames,
)


def stop_of(detail: RunDetail) -> RunStop | None:
    status = detail.run.status
    if status == "running":
        return None
    code: StopCode = "completed"
    if status == "failed":
        code = "failed"
    elif status == "cancelled":
        code = "cancelled"
    elif status == "stopped":
        reasons = {record.reason for record in detail.history}
        code = "stopped"
        if StopReason.PERSON_REJECTED in reasons:
            code = "rejected"
        elif StopReason.PERSON_CANCELLED in reasons:
            code = "cancelled"
    return RunStop(code=code, error=detail.run.error)


def _add(total: Usage, more: Usage) -> Usage:
    cost = (
        None if total.cost is None and more.cost is None else (total.cost or 0) + (more.cost or 0)
    )
    return Usage(
        input_tokens=total.input_tokens + more.input_tokens,
        output_tokens=total.output_tokens + more.output_tokens,
        total_tokens=total.total_tokens + more.total_tokens,
        cost=cost,
    )


def tokens_of(history: list[NodeRunRecord]) -> RunTokens:
    nodes: dict[str, Usage] = {}
    total = Usage()
    for record in history:
        if record.usage is not None:
            nodes[record.node_id] = _add(nodes.get(record.node_id, Usage()), record.usage)
            total = _add(total, record.usage)
    return RunTokens(total=total, nodes=nodes)


async def _document(detail: RunDetail) -> tuple[Workflow, JsonValue] | None:
    versions = engine_context.current().workflows
    run = detail.run
    record = await asyncio.to_thread(versions.get_version, run.workflow_id, run.version)
    if record is None:
        return None
    raw = await asyncio.to_thread(versions.raw_version, run.workflow_id, run.version)
    resolver = await resolver_for(record.workflow)
    return fill_ports(record.workflow, resolver), raw


async def run_view(detail: RunDetail) -> RunDetail:
    found = await _document(detail)
    shown = detail
    document: JsonValue = None
    if found is not None:
        workflow, raw = found
        renames = run_renames(raw, workflow)
        end_ids = [node.id for node in workflow.nodes if isinstance(node, EndNode)]
        shown = detail.model_copy(
            update={
                "node_runs": [rename_node_run(r, renames) for r in detail.node_runs],
                "history": [rename_node_run(r, renames) for r in detail.history],
                "run": detail.run.model_copy(
                    update={"outputs": rename_run_outputs(detail.run.outputs, end_ids, renames)}
                ),
            }
        )
        document = workflow.model_dump(mode="json")
    return shown.model_copy(
        update={
            "outputs": shown.run.outputs,
            "failed_node": shown.run.failed_node,
            "stop_reason": stop_of(shown),
            "tokens": tokens_of(shown.history),
            "workflow": document,
        }
    )
