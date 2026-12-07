import asyncio
import json
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from dbos import DBOS
from fastapi.testclient import TestClient
from pydantic import BaseModel, JsonValue
from runner_support import build, end_node, function, start_node, wire
from sqlalchemy import Engine, text

from backend.database.workflow.records import EventRecord, NodeRunRecord, RunDetail
from backend.packages.workflow.domain.nodes import (
    ScheduleMethod,
    StartNode,
    WebhookMethod,
    Workflow,
)
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.problems import InputProblem, Problem
from backend.packages.workflow.domain.types import ListType, NamedType, TextType
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.dbos_admin import ACTIVE_STATUSES, TICK_NAME
from backend.runtime.api import create_app
from backend.runtime.context import build as build_context
from backend.runtime.settings import Settings

POLL_SECONDS = 0.01
TOKEN = "t" * 24
AUTH = {"Authorization": f"Bearer {TOKEN}"}
TEXT = TextType()
Json = dict[str, JsonValue]


class ErrorDetail(BaseModel):
    code: str
    message: str
    current_version: int | None = None
    problems: list[Problem] = []
    inputs: list[InputProblem] = []


class ErrorBody(BaseModel):
    error: ErrorDetail


def list_workflow(
    workflow_id: str, method: WebhookMethod | ScheduleMethod | None = None
) -> Workflow:
    nodes = [
        start_node(Port(name="topic", type=TEXT)),
        function("pack", "make_list", {"item_type": {"kind": "text"}, "count": 1}),
        end_node(NamedType(name="items", type=ListType(item=TEXT))),
    ]
    if method is not None:
        start = nodes[0]
        assert isinstance(start, StartNode)
        start.settings.method = method
    wires = [wire("start", "topic", "pack", "item1"), wire("pack", "list", "end", "items")]
    return build(workflow_id, nodes, wires)


def dump(workflow: Workflow) -> Json:
    data: Json = json.loads(workflow.model_dump_json())
    return data


def workflow_settings(token: str = TOKEN, **fields: object) -> Settings:
    return Settings.model_validate({"SOSHO_ENGINE_API_TOKEN": token, **fields})


def make_client(folder: Path, skills: Path, web_dist: Path) -> TestClient:
    settings = workflow_settings(
        db_url=f"sqlite:///{folder / 'workflow.sqlite'}",
        skills_dir=skills,
        runs_dir=folder / "runs",
        web_dist=web_dist,
        poll_seconds=POLL_SECONDS,
    )
    return TestClient(create_app(build_context(settings)), headers=AUTH)


@dataclass(frozen=True)
class Reply:
    status_code: int
    payload: JsonValue

    def json(self) -> JsonValue:
        return self.payload


def save(client: TestClient, workflow: Workflow, base: int | None = None) -> Reply:
    body: Json = {"workflow": dump(workflow)}
    if base is not None:
        body["base_version"] = base
    response = client.post(f"/api/workflow/workflows/{workflow.id}/versions", json=body)
    return Reply(response.status_code, response.json())


def store_unchecked(client: TestClient, workflow: Workflow, base: int) -> None:
    async def add() -> None:
        store = engine_context.current().workflows
        store.add_version(workflow.id, base, workflow, datetime.now(UTC))

    run_in_app(client, add)


def create_and_save(client: TestClient, workflow: Workflow) -> Reply:
    body: Json = {"id": workflow.id, "name": workflow.id, "workflow": dump(workflow)}
    created = client.post("/api/workflow/workflows", json=body)
    if created.status_code != 201:
        return Reply(created.status_code, created.json())
    base = f"/api/workflow/workflows/{workflow.id}"
    first = client.get(f"{base}/versions/1").json()
    checked = client.post("/api/workflow/check", json={"workflow": dump(workflow)}).json()
    payload: Json = {
        "workflow_id": workflow.id,
        "version": created.json()["latest_version"],
        "created_at": first["created_at"],
        "derived": checked["derived"],
        "updates": checked["updates"],
    }
    return Reply(201, payload)


def error_of(payload: JsonValue) -> ErrorDetail:
    return ErrorBody.model_validate(payload).error


def run_in_app[R](client: TestClient, work: Callable[[], Awaitable[R]]) -> R:
    portal = client.portal
    assert portal is not None
    return portal.call(work)


def codes(problems: list[Problem]) -> set[str]:
    return {problem.code for problem in problems}


def wait_finished(client: TestClient, run_id: str) -> RunDetail:
    for _ in range(500):
        detail = RunDetail.model_validate(client.get(f"/api/workflow/runs/{run_id}").json())
        if detail.run.status != "running":
            return detail
        time.sleep(0.02)
    raise AssertionError(f"Run {run_id} did not finish.")


def wait_attempt_done(client: TestClient, run_id: str, node_id: str, attempt: int) -> NodeRunRecord:
    for _ in range(500):
        detail = RunDetail.model_validate(client.get(f"/api/workflow/runs/{run_id}").json())
        for record in detail.history:
            if (record.node_id, record.attempt) == (node_id, attempt):
                return record
        time.sleep(0.02)
    raise AssertionError(f"Node {node_id} attempt {attempt} did not finish.")


def parse_events(text: str) -> list[EventRecord]:
    assert text.rstrip().endswith("event: end\ndata: {}")
    frames = [frame for frame in text.split("\n\n") if frame.startswith("id: ")]
    return [EventRecord.model_validate_json(frame.split("data: ", 1)[1]) for frame in frames]


def read_events(client: TestClient, run_id: str, last: int = 0) -> list[EventRecord]:
    headers = {"Last-Event-ID": str(last)} if last else {}
    with client.stream("GET", f"/api/workflow/runs/{run_id}/events", headers=headers) as response:
        assert response.status_code == 200
        return parse_events("".join(response.iter_text()))


WORKFLOW_TABLES = (
    "workflow_workflows",
    "workflow_versions",
    "workflow_runs",
    "workflow_node_runs",
    "workflow_run_events",
    "workflow_human_requests",
    "workflow_catalog",
    "workflow_library",
)
DBOS_TABLES = ("workflow_status", "operation_outputs", "notifications")


def leftover_rows(
    engine: Engine, tables: tuple[str, ...] = WORKFLOW_TABLES + DBOS_TABLES
) -> dict[str, int]:
    found: dict[str, int] = {}
    with engine.connect() as conn:
        for table in tables:
            count = conn.execute(text(f"SELECT count(*) FROM {table}")).scalar_one()  # noqa: S608
            if count:
                found[table] = count
    return found


TICK_WAIT_SECONDS = 10.0


async def clear_schedule_ticks() -> None:
    await DBOS.delete_schedule_async(TICK_NAME)
    deadline = time.monotonic() + TICK_WAIT_SECONDS
    while True:
        active = await DBOS.list_workflows_async(
            name=TICK_NAME, status=ACTIVE_STATUSES, load_input=False, load_output=False
        )
        if not active:
            break
        assert time.monotonic() < deadline, f"{len(active)} schedule ticks are still active"
        await asyncio.sleep(POLL_SECONDS)
    ticks = await DBOS.list_workflows_async(name=TICK_NAME, load_input=False, load_output=False)
    if ticks:
        await DBOS.delete_workflows_async([item.workflow_id for item in ticks])


def delete_created_rows(client: TestClient) -> None:
    run_in_app(client, clear_schedule_ticks)
    for item in client.get("/api/workflow/workflows").json():
        gone = client.delete(f"/api/workflow/workflows/{item['id']}")
        assert gone.status_code == 204, f"{gone.status_code} {gone.text}"
        assert client.get(f"/api/workflow/workflows/{item['id']}").status_code == 404
    engine = engine_context.current().store.engine
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM workflow_library"))
        conn.execute(text("DELETE FROM workflow_catalog"))
    assert leftover_rows(engine) == {}
