import asyncio
from typing import Annotated

from fastapi import APIRouter, Header, Query
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, JsonValue

from backend.database.workflow.records import HumanRequest, RunDetail, RunRecord, RunStatus
from backend.packages.workflow.domain.errors import NotFoundError
from backend.packages.workflow.domain.problems import Refusal
from backend.packages.workflow.domain.versions import VersionRecord
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.control import cancel_run, resume_run
from backend.packages.workflow.engine.dbos_admin import RESUMABLE, dbos_status
from backend.packages.workflow.engine.reruns import RerunStarted, rerun_node
from backend.packages.workflow.engine.resolvers import resolver_for
from backend.packages.workflow.engine.run_files import (
    RunFile,
    list_run_files,
    media_type_of,
    resolve_run_file,
)
from backend.packages.workflow.engine.run_view import run_view
from backend.packages.workflow.engine.starts import read_run, start_run
from backend.routes.workflow.errors import ProblemsError, RefusedError
from backend.routes.workflow.events import event_frames, parse_last_event_id
from backend.routes.workflow.workflows import read_version

router = APIRouter()
RECORD_WAIT_ATTEMPTS = 250
RECORD_WAIT_SECONDS = 0.02
NO_SNIFF = {"X-Content-Type-Options": "nosniff"}


class StartRequest(BaseModel):
    version: int | None = None
    inputs: dict[str, JsonValue] = {}


class RunRef(BaseModel):
    run_id: str
    workflow_id: str
    version: int


async def _await_record(run_id: str) -> None:
    for _ in range(RECORD_WAIT_ATTEMPTS):
        if await read_run(run_id) is not None:
            return
        await asyncio.sleep(RECORD_WAIT_SECONDS)


async def launch(record: VersionRecord, inputs: dict[str, JsonValue]) -> RunRef:
    resolver = await resolver_for(record.workflow)
    result = await start_run(record.workflow, record.version, inputs, resolver)
    if isinstance(result, Refusal):
        raise RefusedError(result)
    await _await_record(result)
    return RunRef(run_id=result, workflow_id=record.workflow_id, version=record.version)


async def _target(workflow_id: str, version: int | None) -> VersionRecord:
    summary = await asyncio.to_thread(engine_context.current().workflows.get, workflow_id)
    if summary is None:
        raise NotFoundError(f"Workflow {workflow_id} was not found.")
    chosen = version if version is not None else summary.latest_version
    if chosen is None:
        raise ProblemsError(f"Workflow {workflow_id} has no version yet.", [])
    return await read_version(workflow_id, chosen)


async def _detail(run_id: str) -> RunDetail:
    detail = await read_run(run_id)
    if detail is None:
        raise NotFoundError(f"Run {run_id} was not found.")
    return detail


@router.post("/workflows/{workflow_id}/runs", status_code=202)
async def start(workflow_id: str, body: StartRequest) -> RunRef:
    return await launch(await _target(workflow_id, body.version), body.inputs)


@router.get("/workflows/{workflow_id}/runs")
async def list_runs(
    workflow_id: str,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    include_sub_runs: bool = False,
) -> list[RunRecord]:
    store = engine_context.current().store
    return await asyncio.to_thread(store.list_runs, workflow_id, limit, offset, include_sub_runs)


@router.get("/runs")
async def list_all_runs(
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    status: RunStatus | None = None,
) -> list[RunRecord]:
    store = engine_context.current().store
    return await asyncio.to_thread(store.list_all_runs, limit, offset, status)


@router.get("/runs/{run_id}")
async def get_run(run_id: str) -> RunDetail:
    detail = await _detail(run_id)
    if detail.run.status != "running":
        return await run_view(detail)
    state = await dbos_status(run_id)
    shown = detail.model_copy(update={"dbos_status": state if state in RESUMABLE else None})
    return await run_view(shown)


@router.post("/runs/{run_id}/cancel", status_code=202)
async def cancel(run_id: str) -> RunDetail:
    await cancel_run(run_id)
    return await run_view(await _detail(run_id))


@router.post("/runs/{run_id}/resume", status_code=202)
async def resume(run_id: str) -> RunDetail:
    await resume_run(run_id)
    return await run_view(await _detail(run_id))


@router.post("/runs/{run_id}/nodes/{node_id}/rerun", status_code=202)
async def rerun(run_id: str, node_id: str) -> RerunStarted | HumanRequest:
    detail = await _detail(run_id)
    record = await read_version(detail.run.workflow_id, detail.run.version)
    resolver = await resolver_for(record.workflow)
    result = await rerun_node(record.workflow, run_id, node_id, resolver)
    if isinstance(result, Refusal):
        raise RefusedError(result)
    return result


@router.get("/runs/{run_id}/events")
async def events(
    run_id: str, last_event_id: Annotated[str | None, Header()] = None
) -> StreamingResponse:
    await _detail(run_id)
    frames = event_frames(run_id, parse_last_event_id(last_event_id))
    return StreamingResponse(frames, media_type="text/event-stream")


@router.get("/runs/{run_id}/files")
async def list_files(run_id: str) -> list[RunFile]:
    await _detail(run_id)
    runs_dir = engine_context.current().settings.runs_dir
    return await asyncio.to_thread(list_run_files, runs_dir, run_id)


@router.get("/runs/{run_id}/files/{path:path}")
async def get_file(run_id: str, path: str) -> FileResponse:
    await _detail(run_id)
    runs_dir = engine_context.current().settings.runs_dir
    found = await asyncio.to_thread(resolve_run_file, runs_dir, run_id, path)
    return FileResponse(found, media_type=media_type_of(found), headers=NO_SNIFF)
