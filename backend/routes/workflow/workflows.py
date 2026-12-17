import asyncio
from datetime import UTC, datetime

from fastapi import APIRouter, Response
from pydantic import BaseModel, Field, JsonValue

from backend.common.errors import ConflictError
from backend.database.workflow.versions import VersionSummary, WorkflowSummary
from backend.packages.workflow.domain.check import parse_workflow
from backend.packages.workflow.domain.errors import NotFoundError
from backend.packages.workflow.domain.load import stored_form
from backend.packages.workflow.domain.nodes import Workflow
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.rename import rename_node
from backend.packages.workflow.domain.seed import seed_workflow
from backend.packages.workflow.domain.types import IDENTIFIER
from backend.packages.workflow.domain.versions import VersionRecord
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.services.checking import (
    Checked,
    DerivedPorts,
    NodeUpdate,
    check_draft,
)
from backend.packages.workflow.services.workflows import delete_workflow
from backend.routes.workflow.errors import ProblemsError

router = APIRouter()


class WorkflowListItem(WorkflowSummary):
    waiting_runs: int = 0


class WorkflowCreate(BaseModel):
    id: str = Field(pattern=IDENTIFIER, max_length=64)
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    workflow: JsonValue = None


class WorkflowRename(BaseModel):
    name: str = Field(min_length=1, max_length=200)


class SaveRequest(BaseModel):
    workflow: JsonValue
    base_version: int | None = Field(default=None, ge=0)


class CheckRequest(BaseModel):
    workflow: JsonValue


class RenameNodeRequest(BaseModel):
    workflow: JsonValue
    node: str
    title: str = Field(min_length=1, max_length=200)


class RenameNodeResponse(BaseModel):
    workflow: JsonValue


class VersionOut(BaseModel):
    workflow_id: str
    version: int
    workflow: JsonValue
    created_at: datetime


class SaveResponse(BaseModel):
    workflow_id: str
    version: int
    created_at: datetime
    derived: dict[str, DerivedPorts]
    updates: dict[str, NodeUpdate]


def _with_id(raw: JsonValue, workflow_id: str | None) -> JsonValue:
    if workflow_id is not None and isinstance(raw, dict):
        return {**raw, "id": workflow_id}
    return raw


def _parsed(raw: JsonValue, workflow_id: str | None = None) -> Workflow | list[Problem]:
    return parse_workflow(_with_id(raw, workflow_id))


async def _summary(workflow_id: str) -> WorkflowListItem:
    context = engine_context.current()
    found = await asyncio.to_thread(context.workflows.get, workflow_id)
    if found is None:
        raise NotFoundError(f"Workflow {workflow_id} was not found.")
    waiting = await asyncio.to_thread(context.store.waiting_counts)
    return WorkflowListItem(**found.model_dump(), waiting_runs=waiting.get(found.id, 0))


@router.get("/workflows")
async def list_workflows() -> list[WorkflowListItem]:
    context = engine_context.current()
    found = await asyncio.to_thread(context.workflows.list_all)
    waiting = await asyncio.to_thread(context.store.waiting_counts)
    return [
        WorkflowListItem(**item.model_dump(), waiting_runs=waiting.get(item.id, 0))
        for item in found
    ]


@router.post("/workflows", status_code=201)
async def create_workflow(body: WorkflowCreate) -> WorkflowListItem:
    if body.workflow is None:
        first = seed_workflow(body.id)
    else:
        parsed = _parsed(body.workflow, body.id)
        if isinstance(parsed, list):
            raise ProblemsError("The workflow JSON is not valid.", parsed)
        checked = await check_draft(parsed)
        if checked.problems:
            raise ProblemsError("The workflow has problems. Fix them, then save.", checked.problems)
        first = parsed
    store = engine_context.current().workflows
    now = datetime.now(UTC)
    await asyncio.to_thread(store.create, body.id, body.name, body.description, first, now)
    return await _summary(body.id)


@router.get("/workflows/{workflow_id}")
async def get_workflow(workflow_id: str) -> WorkflowListItem:
    return await _summary(workflow_id)


@router.patch("/workflows/{workflow_id}")
async def rename_workflow(workflow_id: str, body: WorkflowRename) -> WorkflowListItem:
    renamed = await asyncio.to_thread(
        engine_context.current().workflows.rename, workflow_id, body.name
    )
    if not renamed:
        raise NotFoundError(f"Workflow {workflow_id} was not found.")
    return await _summary(workflow_id)


@router.delete("/workflows/{workflow_id}", status_code=204)
async def remove_workflow(workflow_id: str) -> Response:
    await delete_workflow(workflow_id)
    return Response(status_code=204)


@router.get("/workflows/{workflow_id}/versions")
async def list_versions(workflow_id: str) -> list[VersionSummary]:
    await _summary(workflow_id)
    return await asyncio.to_thread(engine_context.current().workflows.list_versions, workflow_id)


async def read_version(workflow_id: str, version: int) -> VersionRecord:
    record = await asyncio.to_thread(
        engine_context.current().workflows.get_version, workflow_id, version
    )
    if record is None:
        raise NotFoundError(f"Workflow {workflow_id} has no version {version}.")
    return record


async def _version_out(record: VersionRecord) -> VersionOut:
    return VersionOut(
        workflow_id=record.workflow_id,
        version=record.version,
        workflow=stored_form(record.workflow),
        created_at=record.created_at,
    )


@router.get("/workflows/{workflow_id}/latest")
async def get_latest(workflow_id: str) -> VersionOut:
    summary = await _summary(workflow_id)
    if summary.latest_version is None:
        raise NotFoundError(f"Workflow {workflow_id} has no version yet.")
    return await _version_out(await read_version(workflow_id, summary.latest_version))


@router.get("/workflows/{workflow_id}/versions/{version}")
async def get_version(workflow_id: str, version: int) -> VersionOut:
    return await _version_out(await read_version(workflow_id, version))


@router.post("/workflows/{workflow_id}/versions", status_code=201)
async def add_version(workflow_id: str, body: SaveRequest) -> SaveResponse:
    summary = await _summary(workflow_id)
    current = summary.latest_version or 0
    base = current if body.base_version is None else body.base_version
    if base != current:
        raise ConflictError(f"Workflow {workflow_id} is at version {current}.", current)
    parsed = _parsed(body.workflow, workflow_id)
    if isinstance(parsed, list):
        raise ProblemsError("The workflow JSON is not valid.", parsed)
    checked = await check_draft(parsed)
    if checked.problems:
        raise ProblemsError("The workflow has problems. Fix them, then save.", checked.problems)
    store = engine_context.current().workflows
    saved = await asyncio.to_thread(store.add_version, workflow_id, base, parsed, datetime.now(UTC))
    return SaveResponse(
        workflow_id=workflow_id,
        version=saved.version,
        created_at=saved.created_at,
        derived=checked.derived,
        updates=checked.updates,
    )


@router.post("/check")
async def check(body: CheckRequest) -> Checked:
    parsed = _parsed(body.workflow)
    if isinstance(parsed, list):
        return Checked(problems=parsed, derived={})
    return await check_draft(parsed)


@router.post("/rename-node")
async def rename_node_route(body: RenameNodeRequest) -> RenameNodeResponse:
    parsed = _parsed(body.workflow)
    if isinstance(parsed, list):
        raise ProblemsError("The workflow JSON is not valid.", parsed)
    renamed = rename_node(parsed, body.node, body.title)
    if isinstance(renamed, Problem):
        raise ProblemsError("The node cannot get this name.", [renamed])
    return RenameNodeResponse(workflow=stored_form(renamed))
