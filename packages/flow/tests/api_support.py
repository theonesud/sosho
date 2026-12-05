import json
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path

from fastapi.testclient import TestClient
from pydantic import BaseModel, JsonValue
from runner_support import build, end_node, function, start_node, wire
from sosho_flow import (
    EventRecord,
    InputProblem,
    NamedType,
    NodeRunRecord,
    Port,
    Problem,
    RunDetail,
    ScheduleMethod,
    StartNode,
    TextType,
    WebhookMethod,
    Workflow,
)
from sosho_flow import service as flow_service
from sosho_flow.api.app import create_app
from sosho_flow.config import Settings
from sosho_flow.value_types import ListType
from sqlalchemy import Engine, text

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


def flow_settings(token: str = TOKEN, **fields: object) -> Settings:
    return Settings.model_validate({"SOSHO_ENGINE_API_TOKEN": token, **fields})


def make_client(folder: Path, skills: Path, web_dist: Path) -> TestClient:
    settings = flow_settings(
        db_url=f"sqlite:///{folder / 'flow.sqlite'}",
        skills_dir=skills,
        runs_dir=folder / "runs",
        web_dist=web_dist,
        poll_seconds=POLL_SECONDS,
    )
    return TestClient(create_app(flow_service.build(settings)), headers=AUTH)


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
    response = client.post(f"/workflows/{workflow.id}/versions", json=body)
    return Reply(response.status_code, response.json())


def create_and_save(client: TestClient, workflow: Workflow) -> Reply:
    created = client.post("/workflows", json={"id": workflow.id, "name": workflow.id})
    assert created.status_code == 201
    return save(client, workflow, 0)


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
        detail = RunDetail.model_validate(client.get(f"/runs/{run_id}").json())
        if detail.run.status != "running":
            return detail
        time.sleep(0.02)
    raise AssertionError(f"Run {run_id} did not finish.")


def wait_attempt_done(client: TestClient, run_id: str, node_id: str, attempt: int) -> NodeRunRecord:
    for _ in range(500):
        detail = RunDetail.model_validate(client.get(f"/runs/{run_id}").json())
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
    with client.stream("GET", f"/runs/{run_id}/events", headers=headers) as response:
        assert response.status_code == 200
        return parse_events("".join(response.iter_text()))


FLOW_TABLES = (
    "flow_workflows",
    "flow_versions",
    "flow_runs",
    "flow_node_runs",
    "flow_events",
    "flow_human_requests",
    "flow_catalog",
    "flow_library",
)
DBOS_TABLES = ("workflow_status", "operation_outputs", "notifications")


def leftover_rows(
    engine: Engine, tables: tuple[str, ...] = FLOW_TABLES + DBOS_TABLES
) -> dict[str, int]:
    found: dict[str, int] = {}
    with engine.connect() as conn:
        for table in tables:
            count = conn.execute(text(f"SELECT count(*) FROM {table}")).scalar_one()  # noqa: S608
            if count:
                found[table] = count
    return found


def delete_created_rows(client: TestClient) -> None:
    for item in client.get("/workflows").json():
        gone = client.delete(f"/workflows/{item['id']}")
        assert gone.status_code == 204, f"{gone.status_code} {gone.text}"
        assert client.get(f"/workflows/{item['id']}").status_code == 404
    engine = flow_service.current().store.engine
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM flow_library"))
        conn.execute(text("DELETE FROM flow_catalog"))
    assert leftover_rows(engine) == {}
