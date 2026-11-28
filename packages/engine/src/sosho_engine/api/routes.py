import asyncio
import json
import logging
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Header, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, JsonValue, TypeAdapter, ValidationError

from sosho_engine import runtime
from sosho_engine.api import triggers
from sosho_engine.api.triggers import ScheduleInfo, TriggerState, WebhookState
from sosho_engine.errors import BadRequestError, NotFoundError
from sosho_engine.execution import runs
from sosho_engine.execution.runs import ForkRequest, InputRequest, RunDetail, RunSummary
from sosho_engine.execution.scheduler import RunParams
from sosho_engine.spec.catalog import Catalog, JsonDict, build_catalog
from sosho_engine.spec.kinds import ID_PATTERN, MapNode, SubworkflowNode
from sosho_engine.spec.models import Issue, Workflow, WorkflowDraft, draft_to_workflow
from sosho_engine.spec.validation import SpecInvalidError, validate_workflow
from sosho_engine.store.tables import VersionSummary, WorkflowSummary


def check_references(spec: Workflow) -> list[Issue]:
    store = runtime.current().store
    issues: list[Issue] = []
    for node in spec.nodes:
        if not isinstance(node, (MapNode, SubworkflowNode)):
            continue
        try:
            store.get_version(node.workflow_id, node.version)
        except NotFoundError:
            issues.append(Issue("unknown_workflow", "referenced version does not exist", node.id))
    return issues


async def validate_draft(workflow_id: str, draft: WorkflowDraft, version: int) -> list[Issue]:
    spec = draft_to_workflow(draft, workflow_id, version)
    active = runtime.current()
    skills = set(await asyncio.to_thread(active.store.list_skills))
    issues = validate_workflow(spec, active.tools.names(), skills, active.settings.direct_roles)
    issues.extend(await asyncio.to_thread(check_references, spec))
    return issues


log = logging.getLogger(__name__)


class WorkflowCreate(BaseModel):
    id: str
    name: str
    description: str | None = None


class WorkflowPatch(BaseModel):
    name: str | None = None
    description: str | None = None


class ValidateRequest(BaseModel):
    workflow_id: str = "draft"
    draft: WorkflowDraft


class ValidateResponse(BaseModel):
    valid: bool
    issues: list[Issue]


workflows_router = APIRouter()


@workflows_router.get("/nodes")
async def nodes() -> Catalog:
    active = runtime.current()
    skills = await asyncio.to_thread(active.store.list_skills)
    return build_catalog(active.tools, skills, active.queues)


@workflows_router.get("/workflows")
async def list_workflows() -> list[WorkflowSummary]:
    return await asyncio.to_thread(runtime.current().store.list_workflows)


@workflows_router.post("/workflows", status_code=201)
async def create_workflow(body: WorkflowCreate) -> WorkflowSummary:
    if not ID_PATTERN.match(body.id):
        raise SpecInvalidError([Issue("bad_id", "workflow id has an invalid form")])
    store = runtime.current().store
    await asyncio.to_thread(store.create_workflow, body.id, body.name, body.description)
    return await asyncio.to_thread(store.get_workflow, body.id)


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
async def validate(body: ValidateRequest) -> ValidateResponse:
    issues = await validate_draft(body.workflow_id, body.draft, 1)
    return ValidateResponse(valid=not issues, issues=issues)


@workflows_router.get("/workflows/{workflow_id}/versions")
async def list_versions(workflow_id: str) -> list[VersionSummary]:
    return await asyncio.to_thread(runtime.current().store.list_versions, workflow_id)


@workflows_router.post("/workflows/{workflow_id}/versions", status_code=201)
async def add_version(workflow_id: str, draft: WorkflowDraft) -> Workflow:
    store = runtime.current().store
    summary = await asyncio.to_thread(store.get_workflow, workflow_id)
    issues = await validate_draft(workflow_id, draft, (summary.latest_version or 0) + 1)
    if issues:
        raise SpecInvalidError(issues)
    spec = draft_to_workflow(draft, workflow_id, (summary.latest_version or 0) + 1)
    issues = await triggers.bind_issues(spec)
    if issues:
        raise SpecInvalidError(issues)
    saved = await asyncio.to_thread(store.add_version, workflow_id, draft)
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


def _frames(run_id: str, offset: int) -> AsyncIterator[str]:
    async def generate() -> AsyncIterator[str]:
        seq = offset
        async for item in runs.stream_events(run_id, offset):
            seq += 1
            yield f"id: {seq}\ndata: {json.dumps(item.model_dump(mode='json'))}\n\n"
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
async def events(run_id: str, last_event_id: Annotated[int, Header()] = 0) -> StreamingResponse:
    await runs.get_status(run_id)
    return StreamingResponse(_frames(run_id, last_event_id), media_type="text/event-stream")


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
async def manage(name: str, action: str) -> ScheduleInfo | None:
    await triggers.manage_schedule(name, action)
    return None


@triggers_router.delete("/schedules/{name}", status_code=204)
async def delete_schedule(name: str) -> None:
    await triggers.manage_schedule(name, "delete")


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
