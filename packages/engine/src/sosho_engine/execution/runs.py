import asyncio
import uuid
from collections.abc import AsyncIterator

from dbos import DBOS, WorkflowStatus
from pydantic import BaseModel, Field, JsonValue, TypeAdapter, ValidationError

from sosho_engine import runtime
from sosho_engine.errors import BadRequestError, ConflictError, NotFoundError
from sosho_engine.execution.durable import run_options
from sosho_engine.execution.model import (
    ACTIVE_STATUSES,
    ChildId,
    EventKey,
    NodeChild,
    ProgressSnapshot,
    RunEvent,
    RunStatus,
    dbos_statuses,
    engine_status,
    is_after,
)
from sosho_engine.execution.nodes import (
    HUMAN_TOPIC,
    PENDING_EVENT,
    HumanReply,
    PendingEvent,
    RejectedReply,
)
from sosho_engine.execution.runflow import LOG_STREAM, PROGRESS_EVENT, run_workflow
from sosho_engine.execution.scheduler import RunParams
from sosho_engine.host.pi import remove_run_workdirs
from sosho_engine.spec.kinds import HumanAction, TriggerNode


class RunSummary(BaseModel):
    run_id: str
    status: RunStatus
    dbos_status: str
    workflow_id: str | None
    version: int | None
    created_at: int | None
    updated_at: int | None
    app_version: str | None
    forked_from: str | None
    parent_run_id: str | None


class StepSummary(BaseModel):
    step: int
    name: str
    child_run_id: str | None
    error: str | None
    started_at: int | None
    completed_at: int | None
    output: JsonValue = None


class PendingHuman(BaseModel):
    node_id: str
    run_id: str
    prompt: str
    show: str | None
    actions: list[HumanAction]
    wait_seconds: float
    rejected_replies: list[RejectedReply] = []


class RunDetail(BaseModel):
    summary: RunSummary
    output: JsonValue = None
    error: str | None = None
    progress: ProgressSnapshot | None = None
    pending_human: list[PendingHuman] = []
    steps: list[StepSummary] = []


class InputRequest(BaseModel):
    node_id: str
    reply: HumanReply


class ForkRequest(BaseModel):
    node_id: str
    occurrence: int = 1
    item: int | None = Field(default=None, ge=0)


INLINE_KINDS = ("llm", "tool", "router", "join")
RESULT_STEP = "DBOS.getResult"


def _child_item(run_id: str, node_id: str, step: StepSummary) -> int | None:
    child = None if step.child_run_id is None else ChildId.parse(step.child_run_id)
    if step.name == RESULT_STEP or not isinstance(child, NodeChild):
        return None
    if child.run_id != run_id or child.node_id != node_id:
        return None
    return child.item or 0


def _matches(run_id: str, node_id: str, step: StepSummary, item: int | None) -> bool:
    if step.name in {f"{kind}:{node_id}" for kind in INLINE_KINDS}:
        return item is None
    return _child_item(run_id, node_id, step) == (item or 0)


def locate_step(
    run_id: str, node_id: str, steps: list[StepSummary], occurrence: int, item: int | None = None
) -> int:
    matches = [step for step in steps if _matches(run_id, node_id, step, item)]
    if occurrence < 1 or len(matches) < occurrence:
        raise NotFoundError(f"node {node_id} has no execution number {occurrence} in run {run_id}")
    return matches[occurrence - 1].step


RUN_WORKFLOW_NAME = run_workflow.__qualname__
CHUNK = 200
JSON_ADAPTER: TypeAdapter[JsonValue] = TypeAdapter(JsonValue)


def _json_or_repr(value: object) -> JsonValue:
    try:
        return JSON_ADAPTER.validate_python(value)
    except ValidationError:
        return repr(value)[:200]


def _params(status: WorkflowStatus) -> RunParams | None:
    if status.input is None or not status.input["args"]:
        return None
    first = status.input["args"][0]
    if not isinstance(first, dict) or "workflow_id" not in first:
        return None
    return RunParams.model_validate(first)


def summarize(status: WorkflowStatus, waiting: bool = False) -> RunSummary:
    params = _params(status)
    return RunSummary(
        run_id=status.workflow_id,
        status=engine_status(status.status, waiting),
        dbos_status=status.status,
        workflow_id=params.workflow_id if params else None,
        version=params.version if params else None,
        created_at=status.created_at,
        updated_at=status.updated_at,
        app_version=status.app_version,
        forked_from=status.forked_from,
        parent_run_id=params.parent_run_id if params else None,
    )


async def start_run(params: RunParams, mode: str | None = None) -> str:
    store = runtime.current().store
    spec = await asyncio.to_thread(store.get_version, params.workflow_id, params.version)
    trigger = spec.node_map().get(params.trigger_node or spec.entry)
    if not isinstance(trigger, TriggerNode):
        raise NotFoundError(f"trigger node {params.trigger_node} not found")
    if mode is not None and trigger.mode != mode:
        raise ConflictError(
            f"trigger node {trigger.id} has mode {trigger.mode} but this route needs {mode}"
        )
    pinned = params.model_copy(update={"version": spec.version})
    run_id = uuid.uuid4().hex
    await asyncio.to_thread(store.register_run, run_id, params.workflow_id)
    try:
        with run_options(run_id, spec.policy.max_run_seconds):
            await DBOS.start_workflow_async(run_workflow, pinned.model_dump(mode="json"))
    except BaseException:
        await asyncio.to_thread(store.forget_runs, [run_id])
        raise
    return run_id


async def _fetch_page(
    statuses: list[str] | None, workflow_id: str | None, cursor: int
) -> tuple[list[WorkflowStatus], int]:
    if workflow_id is None:
        page = await DBOS.list_workflows_async(
            name=RUN_WORKFLOW_NAME, status=statuses, sort_desc=True, limit=CHUNK, offset=cursor
        )
        return page, len(page)
    store = runtime.current().store
    ids = await asyncio.to_thread(store.run_ids, workflow_id, CHUNK, cursor)
    if not ids:
        return [], 0
    page = await DBOS.list_workflows_async(
        workflow_ids=ids, name=RUN_WORKFLOW_NAME, status=statuses, sort_desc=True
    )
    return page, len(ids)


async def _progress(run_id: str) -> ProgressSnapshot | None:
    raw = await DBOS.get_event_async(run_id, PROGRESS_EVENT, timeout_seconds=0)
    return None if raw is None else ProgressSnapshot.model_validate(raw)


def is_waiting(status: str, pending: list[PendingHuman]) -> bool:
    return engine_status(status) is RunStatus.RUNNING and bool(pending)


async def _is_waiting(status: WorkflowStatus) -> bool:
    if engine_status(status.status) is not RunStatus.RUNNING:
        return False
    pending = await pending_humans(await _progress(status.workflow_id))
    return is_waiting(status.status, pending)


async def _summaries(found: list[WorkflowStatus]) -> list[RunSummary]:
    flags = await asyncio.gather(*(_is_waiting(item) for item in found))
    return [summarize(item, flag) for item, flag in zip(found, flags, strict=True)]


async def _scan(wanted: RunStatus | None, workflow_id: str | None, need: int) -> list[RunSummary]:
    statuses = dbos_statuses(wanted) if wanted is not None else None
    matches: list[RunSummary] = []
    cursor = 0
    while len(matches) < need:
        page, advance = await _fetch_page(statuses, workflow_id, cursor)
        if advance == 0:
            break
        cursor += advance
        summaries = await _summaries(page)
        matches.extend(item for item in summaries if wanted is None or item.status == wanted)
    return matches


def _parse_status(status: str | None) -> RunStatus | None:
    if status is None:
        return None
    try:
        return RunStatus(status)
    except ValueError as error:
        names = ", ".join(item.value for item in RunStatus)
        raise BadRequestError(f"status {status} is unknown, use one of {names}") from error


async def list_runs(
    status: str | None, workflow_id: str | None, limit: int, offset: int
) -> list[RunSummary]:
    wanted = _parse_status(status)
    if workflow_id is None and wanted not in (RunStatus.RUNNING, RunStatus.WAITING):
        statuses = dbos_statuses(wanted) if wanted is not None else None
        page = await DBOS.list_workflows_async(
            name=RUN_WORKFLOW_NAME, status=statuses, sort_desc=True, limit=limit, offset=offset
        )
        return await _summaries(page)
    return (await _scan(wanted, workflow_id, offset + limit))[offset : offset + limit]


async def get_status(run_id: str) -> WorkflowStatus:
    status = await DBOS.get_workflow_status_async(run_id)
    if status is None:
        raise NotFoundError(f"run {run_id} not found")
    return status


async def list_steps(run_id: str) -> list[StepSummary]:
    await get_status(run_id)
    steps = await DBOS.list_workflow_steps_async(run_id)
    return [
        StepSummary(
            step=item["function_id"],
            name=item["function_name"],
            child_run_id=item.get("child_workflow_id"),
            error=str(item["error"]) if item.get("error") else None,
            started_at=item.get("started_at_epoch_ms"),
            completed_at=item.get("completed_at_epoch_ms"),
            output=_json_or_repr(item.get("output")),
        )
        for item in steps
    ]


async def pending_humans(progress: ProgressSnapshot | None) -> list[PendingHuman]:
    waiting = list(progress.waiting.values()) if progress is not None else []
    events = await asyncio.gather(
        *(DBOS.get_event_async(child, PENDING_EVENT, timeout_seconds=0) for child in waiting)
    )
    return [
        PendingHuman(run_id=child, **PendingEvent.model_validate(event).model_dump())
        for child, event in zip(waiting, events, strict=True)
        if event is not None
    ]


async def run_detail(run_id: str) -> RunDetail:
    status = await get_status(run_id)
    progress = await _progress(run_id)
    pending = await pending_humans(progress)
    waiting = is_waiting(status.status, pending)
    return RunDetail(
        summary=summarize(status, waiting),
        output=_json_or_repr(status.output),
        error=str(status.error) if status.error else None,
        progress=progress,
        pending_human=pending if waiting else [],
        steps=await list_steps(run_id),
    )


RUN_EVENT: TypeAdapter[RunEvent] = TypeAdapter(RunEvent)


async def stream_events(run_id: str, last: EventKey) -> AsyncIterator[RunEvent]:
    await get_status(run_id)
    async for item in DBOS.read_stream_async(run_id, LOG_STREAM):
        event = RUN_EVENT.validate_python(item)
        if is_after(event, last):
            yield event


async def send_input(run_id: str, node_id: str, reply: HumanReply) -> None:
    detail = await run_detail(run_id)
    match = [item for item in detail.pending_human if item.node_id == node_id]
    if not match:
        raise ConflictError(f"node {node_id} of run {run_id} does not wait for input")
    child = match[0].run_id
    if reply.action not in match[0].actions:
        await DBOS.send_async(child, reply.model_dump(mode="json"), HUMAN_TOPIC)
        raise ConflictError(f"action {reply.action} is not allowed")
    store = runtime.current().store
    if not await asyncio.to_thread(store.claim_reply, child):
        raise ConflictError(f"node {node_id} of run {run_id} has a reply already")
    try:
        await DBOS.send_async(child, reply.model_dump(mode="json"), HUMAN_TOPIC)
    except Exception:
        await asyncio.to_thread(store.release_reply, child)
        raise


async def cancel_run(run_id: str) -> None:
    await get_status(run_id)
    await DBOS.cancel_workflow_async(run_id, cancel_children=True)


async def _cancelled_descendants(run_id: str) -> list[str]:
    children = await DBOS.list_workflows_async(parent_workflow_id=run_id, load_input=False)
    found: list[str] = []
    for child in children:
        found.extend(await _cancelled_descendants(child.workflow_id))
        if engine_status(child.status) is RunStatus.CANCELLED:
            found.append(child.workflow_id)
    return found


async def resume_run(run_id: str) -> str:
    await get_status(run_id)
    for child_id in await _cancelled_descendants(run_id):
        await DBOS.resume_workflow_async(child_id)
    handle = await DBOS.resume_workflow_async(run_id)
    return handle.workflow_id


async def fork_run(run_id: str, node_id: str, occurrence: int, item: int | None = None) -> str:
    steps = await list_steps(run_id)
    start = locate_step(run_id, node_id, steps, occurrence, item)
    version = runtime.current().settings.app_version
    handle = await DBOS.fork_workflow_async(run_id, start, application_version=version)
    params = _params(await get_status(run_id))
    if params is not None:
        await asyncio.to_thread(
            runtime.current().store.register_run, handle.workflow_id, params.workflow_id
        )
    return handle.workflow_id


async def _descendants(run_id: str) -> list[tuple[str, str]]:
    children = await DBOS.list_workflows_async(parent_workflow_id=run_id, load_input=False)
    found: list[tuple[str, str]] = []
    for child in children:
        found.append((child.workflow_id, child.status))
        found.extend(await _descendants(child.workflow_id))
    return found


async def _is_indexed(run_id: str) -> bool:
    return await asyncio.to_thread(runtime.current().store.run_exists, run_id)


async def _delete_trees(run_ids: list[str], missing_ok: bool = False) -> None:
    tree: list[tuple[str, str]] = []
    present: list[str] = []
    gone: list[str] = []
    for run_id in run_ids:
        found = await DBOS.get_workflow_status_async(run_id)
        if found is None and (missing_ok or await _is_indexed(run_id)):
            gone.append(run_id)
            continue
        present.append(run_id)
        tree.append((run_id, (await get_status(run_id)).status))
        tree.extend(await _descendants(run_id))
    active = [name for name, status in tree if status in ACTIVE_STATUSES]
    if active:
        raise ConflictError(
            f"run {active[0]} is not finished, cancel it first ({len(active)} active runs)"
        )
    if present:
        await DBOS.delete_workflows_async(present, delete_children=True)
    active = runtime.current()
    forgotten = [*gone, *(name for name, _ in tree)]
    await asyncio.to_thread(active.store.forget_runs, forgotten)
    await asyncio.to_thread(remove_run_workdirs, active.settings.runs_dir, forgotten)


async def delete_run(run_id: str) -> None:
    await _delete_trees([run_id])


async def indexed_run_ids(workflow_id: str) -> list[str]:
    store = runtime.current().store
    found: list[str] = []
    while ids := await asyncio.to_thread(store.run_ids, workflow_id, CHUNK, len(found)):
        found.extend(ids)
    return found


async def delete_workflow_runs(run_ids: list[str]) -> None:
    await _delete_trees(run_ids, missing_ok=True)
