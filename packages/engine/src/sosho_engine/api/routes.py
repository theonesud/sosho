import asyncio
import json
import logging
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Body, Header, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, JsonValue, TypeAdapter, ValidationError

from sosho_engine import runtime
from sosho_engine.api import triggers
from sosho_engine.api.triggers import ScheduleAction, ScheduleInfo, TriggerState, WebhookState
from sosho_engine.errors import BadRequestError, NotFoundError, VersionConflictError
from sosho_engine.execution import runs
from sosho_engine.execution.model import EventKey, event_id, parse_event_id
from sosho_engine.execution.runs import ForkRequest, InputRequest, RunDetail, RunSummary
from sosho_engine.execution.scheduler import RunParams
from sosho_engine.spec.catalog import Catalog, JsonDict, build_catalog
from sosho_engine.spec.kinds import IDENTIFIER, MapNode, SubworkflowNode
from sosho_engine.spec.models import Issue, Workflow, WorkflowDraft
from sosho_engine.spec.validation import (
    Checked,
    CheckEnv,
    SpecInvalidError,
    check_draft,
    parse_issues,
)
from sosho_engine.store.repository import Store
from sosho_engine.store.tables import VersionSummary, WorkflowSummary


def _children(store: Store, draft: WorkflowDraft) -> dict[tuple[str, int], Workflow]:
    found: dict[tuple[str, int], Workflow] = {}
    for node in draft.nodes:
        if isinstance(node, (MapNode, SubworkflowNode)):
            try:
                found[(node.workflow_id, node.version)] = store.get_version(
                    node.workflow_id, node.version
                )
            except NotFoundError:
                continue
    return found


async def check_saved(workflow_id: str, draft: WorkflowDraft, version: int) -> Checked:
    active = runtime.current()
    skills = await asyncio.to_thread(active.store.list_skills)
    children = await asyncio.to_thread(_children, active.store, draft)
    env = CheckEnv(
        tools=active.tools.by_name(),
        skills=skills,
        direct_roles=active.settings.direct_roles,
        children=children,
    )
    return check_draft(draft, workflow_id, version, env)


async def next_version(workflow_id: str) -> int:
    try:
        summary = await asyncio.to_thread(runtime.current().store.get_workflow, workflow_id)
    except NotFoundError:
        return 1
    return (summary.latest_version or 0) + 1


log = logging.getLogger(__name__)


class WorkflowCreate(BaseModel):
    id: str = Field(pattern=IDENTIFIER)
    name: str
    description: str | None = None
    draft: WorkflowDraft | None = None


class SaveRequest(WorkflowDraft):
    base_version: int | None = Field(default=None, ge=0)

    def to_draft(self) -> WorkflowDraft:
        return WorkflowDraft.model_validate(self.model_dump(exclude={"base_version"}))


class WorkflowPatch(BaseModel):
    name: str | None = None
    description: str | None = None


class ValidateRequest(BaseModel):
    workflow_id: str = "draft"
    draft: JsonValue


class ValidateResponse(BaseModel):
    valid: bool
    issues: list[Issue]


workflows_router = APIRouter()


@workflows_router.get("/nodes")
async def nodes() -> Catalog:
    active = runtime.current()
    skills = await asyncio.to_thread(active.store.list_skills)
    return build_catalog(active.tools, skills, active.queues, active.settings.direct_roles)


@workflows_router.get("/workflows")
async def list_workflows() -> list[WorkflowSummary]:
    return await asyncio.to_thread(runtime.current().store.list_workflows)


@workflows_router.post("/workflows", status_code=201)
async def create_workflow(body: WorkflowCreate) -> WorkflowSummary:
    store = runtime.current().store
    first = None
    if body.draft is not None:
        first = await _checked_spec(body.id, body.draft, 1)
    await asyncio.to_thread(store.create_workflow, body.id, body.name, body.description, first)
    if first is not None:
        try:
            await triggers.bind_latest(body.id)
        except Exception:
            await triggers.unbind(body.id)
            await asyncio.to_thread(store.delete_workflow, body.id)
            raise
    return await asyncio.to_thread(store.get_workflow, body.id)


async def _checked_spec(workflow_id: str, draft: WorkflowDraft, version: int) -> Workflow:
    spec = (await check_saved(workflow_id, draft, version)).require()
    issues = await triggers.bind_issues(spec)
    if issues:
        raise SpecInvalidError(issues)
    return spec


@workflows_router.get("/workflows/{workflow_id}")
async def get_workflow(workflow_id: str) -> WorkflowSummary:
    return await asyncio.to_thread(runtime.current().store.get_workflow, workflow_id)


@workflows_router.patch("/workflows/{workflow_id}")
async def patch_workflow(workflow_id: str, body: WorkflowPatch) -> WorkflowSummary:
    store = runtime.current().store
    await asyncio.to_thread(store.update_workflow, workflow_id, body.name, body.description)
    return await asyncio.to_thread(store.get_workflow, workflow_id)


@workflows_router.delete("/workflows/{workflow_id}", status_code=204)
async def delete_workflow(workflow_id: str) -> None:
    store = runtime.current().store
    await asyncio.to_thread(store.get_workflow, workflow_id)
    run_ids = await runs.indexed_run_ids(workflow_id)
    await runs.delete_workflow_runs(run_ids)
    await triggers.unbind(workflow_id)
    await asyncio.to_thread(store.delete_workflow, workflow_id)


@workflows_router.post("/validate")
async def validate(raw: Annotated[JsonValue, Body()]) -> ValidateResponse:
    try:
        body = ValidateRequest.model_validate(raw)
    except ValidationError as error:
        return ValidateResponse(valid=False, issues=parse_issues(error, raw))
    try:
        draft = WorkflowDraft.model_validate(body.draft)
    except ValidationError as error:
        return ValidateResponse(valid=False, issues=parse_issues(error, raw, ("draft",)))
    version = await next_version(body.workflow_id)
    checked = await check_saved(body.workflow_id, draft, version)
    issues = list(checked.issues)
    return ValidateResponse(valid=not checked.errors, issues=issues)


@workflows_router.get("/workflows/{workflow_id}/versions")
async def list_versions(workflow_id: str) -> list[VersionSummary]:
    return await asyncio.to_thread(runtime.current().store.list_versions, workflow_id)


@workflows_router.post("/workflows/{workflow_id}/versions", status_code=201)
async def add_version(workflow_id: str, body: SaveRequest) -> Workflow:
    store = runtime.current().store
    summary = await asyncio.to_thread(store.get_workflow, workflow_id)
    current = summary.latest_version or 0
    base = current if body.base_version is None else body.base_version
    if base != current:
        raise VersionConflictError(workflow_id, current)
    spec = await _checked_spec(workflow_id, body.to_draft(), base + 1)
    saved = await asyncio.to_thread(store.add_version, workflow_id, base, spec)
    try:
        await triggers.bind_latest(workflow_id)
    except Exception:
        await _roll_back(workflow_id, saved.version)
        raise
    return saved


async def _roll_back(workflow_id: str, version: int) -> None:
    await asyncio.to_thread(runtime.current().store.delete_version, workflow_id, version)
    try:
        await triggers.bind_latest(workflow_id)
    except Exception:
        log.exception("save rollback: could not restore the bindings of %s", workflow_id)


@workflows_router.get("/workflows/{workflow_id}/versions/{version}")
async def get_version(workflow_id: str, version: int) -> Workflow:
    return await asyncio.to_thread(runtime.current().store.get_version, workflow_id, version)


class StartRequest(BaseModel):
    version: int | None = None
    input: JsonDict = {}
    trigger_node: str | None = None


class RunRef(BaseModel):
    run_id: str


def _frames(run_id: str, last: EventKey) -> AsyncIterator[str]:
    async def generate() -> AsyncIterator[str]:
        async for item in runs.stream_events(run_id, last):
            yield f"id: {event_id(item)}\ndata: {json.dumps(item.model_dump(mode='json'))}\n\n"
        yield "event: end\ndata: {}\n\n"

    return generate()


runs_router = APIRouter()


@runs_router.post("/workflows/{workflow_id}/runs", status_code=202)
async def start(workflow_id: str, body: StartRequest) -> RunRef:
    params = RunParams(
        workflow_id=workflow_id,
        version=body.version,
        input=body.input,
        trigger_node=body.trigger_node,
    )
    return RunRef(run_id=await runs.start_run(params))


@runs_router.get("/runs")
async def list_runs(
    status: str | None = None,
    workflow_id: str | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[RunSummary]:
    return await runs.list_runs(status, workflow_id, limit, offset)


@runs_router.get("/runs/{run_id}")
async def detail(run_id: str) -> RunDetail:
    return await runs.run_detail(run_id)


@runs_router.delete("/runs/{run_id}", status_code=204)
async def delete(run_id: str) -> None:
    await runs.delete_run(run_id)


@runs_router.get("/runs/{run_id}/events")
async def events(
    run_id: str, last_event_id: Annotated[str | None, Header()] = None
) -> StreamingResponse:
    last = parse_event_id(last_event_id)
    await runs.get_status(run_id)
    return StreamingResponse(_frames(run_id, last), media_type="text/event-stream")


@runs_router.post("/runs/{run_id}/input", status_code=202)
async def send_input(run_id: str, body: InputRequest) -> RunRef:
    await runs.send_input(run_id, body.node_id, body.reply)
    return RunRef(run_id=run_id)


@runs_router.post("/runs/{run_id}/cancel", status_code=202)
async def cancel(run_id: str) -> RunRef:
    await runs.cancel_run(run_id)
    return RunRef(run_id=run_id)


@runs_router.post("/runs/{run_id}/resume", status_code=202)
async def resume(run_id: str) -> RunRef:
    return RunRef(run_id=await runs.resume_run(run_id))


@runs_router.post("/runs/{run_id}/fork", status_code=202)
async def fork(run_id: str, body: ForkRequest) -> RunRef:
    return RunRef(run_id=await runs.fork_run(run_id, body.node_id, body.occurrence, body.item))


BODY_ADAPTER: TypeAdapter[JsonValue] = TypeAdapter(JsonValue)


async def _body_dict(request: Request) -> JsonDict:
    raw = await request.body()
    if not raw:
        return {}
    try:
        parsed = BODY_ADAPTER.validate_json(raw)
    except ValidationError as error:
        raise BadRequestError("the request body is not valid JSON") from error
    return parsed if isinstance(parsed, dict) else {"payload": parsed}


triggers_router = APIRouter()
webhook_router = APIRouter()


@triggers_router.get("/workflows/{workflow_id}/triggers")
async def get_triggers(workflow_id: str) -> TriggerState:
    return await triggers.trigger_state(workflow_id)


@triggers_router.post("/workflows/{workflow_id}/webhooks/{node_id}/token")
async def regenerate_token(workflow_id: str, node_id: str) -> WebhookState:
    return await triggers.regenerate_token(workflow_id, node_id)


@triggers_router.get("/schedules")
async def list_schedules() -> list[ScheduleInfo]:
    return await triggers.list_schedules()


@triggers_router.post("/schedules/{name}/{action}", status_code=202)
async def manage(name: str, action: ScheduleAction) -> ScheduleInfo | None:
    await triggers.manage_schedule(name, action)
    return None


@webhook_router.post("/webhooks/{workflow_id}/{node_id}", status_code=202)
async def webhook(
    workflow_id: str,
    node_id: str,
    request: Request,
    x_sosho_token: Annotated[str, Header()],
) -> RunRef:
    row = await triggers.verify_webhook(workflow_id, node_id, x_sosho_token)
    params = RunParams(
        workflow_id=workflow_id,
        version=row.version,
        input=await _body_dict(request),
        trigger_node=node_id,
    )
    return RunRef(run_id=await runs.start_run(params, "webhook"))
