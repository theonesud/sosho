from datetime import UTC, datetime

from api_support import (
    codes,
    create_and_save,
    dump,
    error_of,
    list_workflow,
    read_events,
    run_in_app,
    save,
    store_unchecked,
    wait_attempt_done,
    wait_finished,
)
from dbos import DBOS
from fastapi.testclient import TestClient
from pydantic import BaseModel, ConfigDict, Field, JsonValue, TypeAdapter
from runner_support import wire
from steps_names import agent, research_workflow

from backend.database.workflow.records import RunRecord
from backend.database.workflow.versions import WorkflowRepo
from backend.packages.workflow.domain.nodes import ScheduleMethod, WebhookMethod
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine import tick
from backend.packages.workflow.engine.reruns import RerunStarted
from backend.packages.workflow.library.catalog import LibraryItem
from backend.packages.workflow.library.roles import Role
from backend.packages.workflow.services.catalog import Skill
from backend.packages.workflow.services.checking import Checked
from backend.routes.workflow.runs import RunRef
from backend.routes.workflow.workflows import SaveResponse, VersionOut, WorkflowListItem

MINUTE = datetime(2026, 12, 4, 4, 30, tzinfo=UTC)
LIBRARY = TypeAdapter(list[LibraryItem])
ROLES = TypeAdapter(list[Role])
SKILLS = TypeAdapter(list[Skill])
RUNS = TypeAdapter(list[RunRecord])


class RawProblems(BaseModel):
    problems: list[dict[str, JsonValue]]


class ShownNode(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    type: str
    title: str
    fixed: dict[str, JsonValue]
    settings: dict[str, JsonValue]


class ShownWire(BaseModel):
    from_node: str
    from_port: str
    to_node: str
    to_port: str


class ShownWorkflow(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    schema_version: int = Field(alias="schema")
    id: str
    nodes: list[ShownNode]
    wires: list[ShownWire]


class RawEnvelope(BaseModel):
    error: RawProblems


def save_conflict_problems_and_check(client: TestClient) -> None:
    assert (
        client.get("/api/workflow/workflows", headers={"Authorization": "Bearer wrong"}).status_code
        == 401
    )
    assert client.get("/health", headers={"Authorization": ""}).json()["status"] == "ok"
    workflow = list_workflow("alpha")
    response = create_and_save(client, workflow)
    assert response.status_code == 201
    first = SaveResponse.model_validate(response.json())
    assert first.version == 1
    assert set(first.derived) == {"start", "pack", "end"}
    assert [p.name for p in first.derived["pack"].inputs] == ["item1", "item2"]
    assert (
        client.post("/api/workflow/workflows", json={"id": "alpha", "name": "x"}).status_code == 409
    )

    stale = save(client, workflow, 0)
    assert stale.status_code == 409
    assert (error_of(stale.json()).code, error_of(stale.json()).current_version) == (
        "version_conflict",
        1,
    )

    workflow.wires[1] = workflow.wires[1].model_copy(update={"from_port": "ghost"})
    broken = save(client, workflow, 1)
    assert broken.status_code == 422
    assert error_of(broken.json()).code == "workflow_invalid"
    assert "broken_wire" in codes(error_of(broken.json()).problems)
    raw = RawEnvelope.model_validate(broken.json()).error.problems
    assert all({"field", "severity"} <= set(problem) for problem in raw)
    assert (
        VersionOut.model_validate(client.get("/api/workflow/workflows/alpha/latest").json()).version
        == 1
    )
    checked = Checked.model_validate(
        client.post("/api/workflow/check", json={"workflow": dump(workflow)}).json()
    )
    assert "broken_wire" in codes(checked.problems)
    assert set(checked.derived) == {"start", "pack", "end"}
    garbage = client.post("/api/workflow/check", json={"workflow": {"id": "alpha", "nodes": 3}})
    assert codes(Checked.model_validate(garbage.json()).problems) == {"settings_invalid"}
    first_problem = RawProblems.model_validate(garbage.json()).problems[0]
    assert (first_problem["field"], first_problem["severity"]) == (["nodes"], "error")
    empty = save(client, workflow.model_copy(update={"nodes": []}), 1)
    assert empty.status_code == 422
    assert "start_count" in codes(error_of(empty.json()).problems)

    listed = client.get("/api/workflow/workflows/alpha/versions").json()
    assert [row["version"] for row in listed] == [1]
    assert datetime.fromisoformat(listed[0]["created_at"]) == first.created_at
    stamps = [datetime.fromisoformat(row["created_at"]) for row in listed]
    assert stamps == sorted(stamps)
    assert (
        WorkflowListItem.model_validate(
            client.get("/api/workflow/workflows/alpha").json()
        ).latest_version
        == 1
    )
    assert (
        VersionOut.model_validate(client.get("/api/workflow/workflows/alpha/latest").json()).version
        == 1
    )
    original = client.get("/api/workflow/workflows/alpha/versions/1").json()
    assert original["workflow"]["wires"][1]["from_port"] == "list"
    assert client.get("/api/workflow/workflows/alpha/versions/9").status_code == 404
    assert client.get("/api/workflow/workflows/ghost/latest").status_code == 404
    assert (
        client.post("/api/workflow/workflows/alpha/versions", json={"workflow": 5}).status_code
        == 422
    )


def catalog_lists_library_roles_skills_and_tools(client: TestClient) -> None:
    library = {
        item.id: item
        for item in LIBRARY.validate_python(client.get("/api/workflow/catalog/library").json())
    }
    assert set(library) == {
        "make_list",
        "convert_type",
        "join_list",
        "youtube_transcript",
        "github_repo_info",
        "x_posts_fetch",
        "embed",
        "write_file",
        "read_file",
    }
    properties = library["make_list"].settings_schema["properties"]
    assert isinstance(properties, dict)
    assert set(properties) == {"item_type", "count"}
    assert [p.name for p in library["make_list"].example_outputs] == ["list"]
    roles = {
        r.name: r for r in ROLES.validate_python(client.get("/api/workflow/catalog/roles").json())
    }
    assert (roles["decision"].direct, roles["main"].direct) == (True, False)
    assert roles["main"].description
    assert [(r.name, r.label, r.node) for r in roles.values() if not r.node] == [
        ("decision", "Decision", False),
        ("embed", "Embedding", False),
    ]
    assert (roles["main"].label, roles["local-uncensored"].label) == (
        "Smart",
        "Private, on this machine",
    )
    skills = SKILLS.validate_python(client.get("/api/workflow/catalog/skills").json())
    assert [(s.name, s.description) for s in skills] == [("demo", "A demo skill.")]
    assert roles["local-uncensored"].concurrency == 1
    assert client.get("/api/workflow/catalog/tools").json() == []
    stored = '[{"name": "bash", "description": "Run a command."}]'
    engine_context.current().store.save_catalog("tools", stored, datetime.now(UTC))
    assert client.get("/api/workflow/catalog/tools").json() == [
        {"name": "bash", "description": "Run a command."}
    ]
    assert (
        client.get("/api/workflow/catalog/tools", headers={"Authorization": "x"}).status_code == 401
    )


def run_streams_events_refuses_bad_input_and_reruns_a_node(client: TestClient) -> None:
    assert create_and_save(client, list_workflow("beta")).status_code == 201
    started = client.post("/api/workflow/workflows/beta/runs", json={"inputs": {"topic": "tea"}})
    assert started.status_code == 202
    run_id = RunRef.model_validate(started.json()).run_id
    live = read_events(client, run_id)
    detail = wait_finished(client, run_id)
    assert (detail.run.status, detail.run.outputs) == ("done", {"list": ["tea"]})
    assert {n.node_id for n in detail.node_runs} == {"start", "pack", "end"}
    replay = read_events(client, run_id)
    assert replay == live
    assert [e.seq for e in replay] == sorted(e.seq for e in replay)
    pack = [(e.status, e.outputs) for e in replay if e.node_id == "pack"]
    assert pack == [("running", {}), ("done", {"list": ["tea"]})]
    run_events = [(e.kind, e.status) for e in replay if e.node_id is None]
    assert run_events == [("run_status", "running"), ("run_status", "done")]
    assert all(e.started_at or e.finished_at for e in replay)

    bad = client.post("/api/workflow/workflows/beta/runs", json={"inputs": {"other": 1}})
    assert bad.status_code == 422
    assert {i.port for i in error_of(bad.json()).inputs} == {"topic", "other"}
    assert client.post("/api/workflow/workflows/beta/runs", json={"version": 7}).status_code == 404
    broken = list_workflow("beta")
    broken.wires[1] = broken.wires[1].model_copy(update={"from_port": "ghost"})
    store_unchecked(client, broken, 1)
    refused = client.post(
        "/api/workflow/workflows/beta/runs", json={"version": 2, "inputs": {"topic": "x"}}
    )
    assert refused.status_code == 422
    assert "broken_wire" in codes(error_of(refused.json()).problems)

    again = client.post(f"/api/workflow/runs/{run_id}/nodes/pack/rerun")
    assert again.status_code == 202
    started_again = RerunStarted.model_validate(again.json())
    assert started_again == RerunStarted(node_run_id=f"{run_id}:pack:2", attempt=2)
    wait_attempt_done(client, run_id, "pack", 2)
    later = read_events(client, run_id, replay[-1].seq)
    assert [(e.node_id, e.attempt, e.status) for e in later] == [
        ("pack", 2, "running"),
        ("pack", 2, "done"),
    ]
    assert client.post(f"/api/workflow/runs/{run_id}/nodes/ghost/rerun").status_code == 422
    assert client.post("/api/workflow/runs/none/nodes/pack/rerun").status_code == 404
    assert client.get("/api/workflow/runs/none").status_code == 404
    listed = RUNS.validate_python(client.get("/api/workflow/workflows/beta/runs").json())
    assert [r.id for r in listed] == [run_id]


def webhook_starts_a_run_and_a_second_workflow_cannot_take_the_path(client: TestClient) -> None:
    hooked = list_workflow("hooked", WebhookMethod(path="incoming"))
    assert create_and_save(client, hooked).status_code == 201
    started = client.post("/api/workflow/hooks/incoming", json={"topic": "rain"})
    assert started.status_code == 202
    finished = wait_finished(client, RunRef.model_validate(started.json()).run_id)
    assert finished.run.outputs == {"list": ["rain"]}
    assert client.post("/api/workflow/hooks/incoming", json={"topic": 5}).status_code == 422
    assert client.post("/api/workflow/hooks/incoming", content=b"[1]").status_code == 400
    assert client.post("/api/workflow/hooks/nothing", json={}).status_code == 404
    assert (
        client.post("/api/workflow/hooks/incoming", headers={"Authorization": ""}).status_code
        == 401
    )

    rival = list_workflow("rival", WebhookMethod(path="incoming"))
    refused_save = create_and_save(client, rival)
    assert refused_save.status_code == 422
    assert codes(error_of(refused_save.json()).problems) == {"webhook_conflict"}
    assert client.get("/api/workflow/workflows/rival").status_code == 404
    blank = {"id": "rival", "name": "rival"}
    assert client.post("/api/workflow/workflows", json=blank).status_code == 201
    store_unchecked(client, rival, 1)
    conflict = Checked.model_validate(
        client.post("/api/workflow/check", json={"workflow": dump(rival)}).json()
    )
    assert "webhook_conflict" in codes(conflict.problems)
    assert client.post("/api/workflow/hooks/incoming", json={"topic": "x"}).status_code == 409
    moved = list_workflow("rival", WebhookMethod(path="elsewhere"))
    assert save(client, moved, 2).status_code == 201
    last = client.post("/api/workflow/hooks/incoming", json={"topic": "x"})
    assert last.status_code == 202
    assert wait_finished(client, RunRef.model_validate(last.json()).run_id).run.status == "done"


async def run_schedule_tick() -> None:
    handle = await DBOS.start_workflow_async(tick.schedule_tick, MINUTE, None)
    await handle.get_result()


def schedule_starts_a_due_run_once(client: TestClient) -> None:
    method = ScheduleMethod(every="day", at="04:30")
    saved = create_and_save(client, list_workflow("timed", method, "dawn"))
    assert saved.status_code == 201
    quiet = run_in_app(client, lambda: tick.start_due(datetime(2026, 12, 4, 4, 31, tzinfo=UTC)))
    assert quiet == []
    first = run_in_app(client, lambda: tick.start_due(MINUTE))
    second = run_in_app(client, lambda: tick.start_due(MINUTE))
    assert len(first) == 1
    assert second == first
    run_in_app(client, run_schedule_tick)
    detail = wait_finished(client, first[0])
    assert detail.run.outputs == {"list": ["dawn"]}
    listed = RUNS.validate_python(client.get("/api/workflow/workflows/timed/runs").json())
    assert [r.id for r in listed] == first
    events = read_events(client, first[0])
    assert [e.status for e in events if e.node_id is None] == ["running", "done"]


def prune_removes_only_finished_ticks_older_than_one_day(client: TestClient) -> None:
    long_ago = datetime(2000, 1, 1, tzinfo=UTC)
    far_ahead = datetime(2100, 1, 1, tzinfo=UTC)
    assert run_in_app(client, lambda: tick.prune_ticks(long_ago)) == 0
    assert run_in_app(client, lambda: tick.prune_ticks(far_ahead)) >= 1
    assert run_in_app(client, lambda: tick.prune_ticks(far_ahead)) == 0


def _schema_one_document() -> JsonValue:
    text: JsonValue = {"kind": "text"}
    topic: JsonValue = {"name": "topic", "type": text, "required": True, "default": None}
    answer: JsonValue = {"name": "answer", "type": text, "required": True, "default": None}
    scan_results: JsonValue = {
        "name": "scan_results",
        "type": text,
        "required": True,
        "default": None,
    }
    return {
        "id": "legacy",
        "nodes": [
            {
                "id": "start",
                "type": "start",
                "inputs": [],
                "outputs": [topic],
                "settings": {"inputs": [topic], "method": {"kind": "manual"}},
            },
            {
                "id": "writer",
                "type": "agent",
                "title": "Scan",
                "inputs": [topic],
                "outputs": [answer],
                "settings": {
                    "role": "local-uncensored",
                    "prompt_base": "Calm",
                    "user_prompt": "Write about {topic}.",
                },
            },
            {
                "id": "reviewer",
                "type": "agent",
                "title": "Report",
                "inputs": [scan_results],
                "outputs": [answer],
                "settings": {"role": "local-uncensored", "user_prompt": "Review {scan_results}."},
            },
            {
                "id": "end",
                "type": "end",
                "inputs": [answer],
                "outputs": [],
                "settings": {"outputs": [{"name": "answer", "type": text}]},
            },
        ],
        "wires": [
            {"from_node": "start", "from_port": "topic", "to_node": "writer", "to_port": "topic"},
            {
                "from_node": "writer",
                "from_port": "answer",
                "to_node": "reviewer",
                "to_port": "scan_results",
            },
            {"from_node": "reviewer", "from_port": "answer", "to_node": "end", "to_port": "answer"},
        ],
    }


def schema_one_document_is_upgraded_on_read_and_never_rewritten(client: TestClient) -> None:
    document = _schema_one_document()
    base = "/api/workflow/workflows"
    assert client.post(base, json={"id": "legacy", "name": "legacy"}).status_code == 201
    engine = engine_context.current().store.engine
    repo = WorkflowRepo(engine)
    repo.add_version("legacy", 1, document, datetime.now(UTC))
    row = repo.get_version("legacy", 2)
    assert row is not None
    assert row.workflow == document
    reply = client.get(f"{base}/legacy/versions/2")
    assert reply.status_code == 200
    stored = VersionOut.model_validate(reply.json()).workflow
    shown = ShownWorkflow.model_validate(stored)
    assert shown.schema_version == 5
    writer = next(n for n in shown.nodes if n.id == "writer")
    assert "prompt_base" not in writer.settings
    reviewer = next(n for n in shown.nodes if n.id == "reviewer")
    assert reviewer.settings["user_prompt"] == "Review {scan}."
    renamed = {(w.from_port, w.to_port) for w in shown.wires}
    assert renamed == {("topic", "topic"), ("scan", "scan"), ("report", "report")}
    sent = {
        "id": shown.id,
        "nodes": [n.model_dump() for n in shown.nodes],
        "wires": [w.model_dump() for w in shown.wires],
    }
    body = {"workflow": document}
    checked = Checked.model_validate(client.post("/api/workflow/check", json=body).json())
    assert checked.problems == []
    assert [p.name for p in checked.derived["writer"].inputs] == ["topic"]
    assert [p.name for p in checked.derived["writer"].outputs] == ["scan"]
    assert [p.name for p in checked.derived["reviewer"].inputs] == ["scan"]
    assert [p.name for p in checked.derived["end"].outputs] == ["report"]
    assert checked.sources["reviewer"] == {"scan": "wired"}
    assert checked.sources["end"] == {"report": "wired"}
    again = client.post("/api/workflow/check", json={"workflow": sent})
    assert Checked.model_validate(again.json()).problems == []
    unchanged = repo.get_version("legacy", 2)
    assert unchanged is not None
    assert unchanged.workflow == document
    newer = client.post("/api/workflow/check", json={"workflow": {**sent, "schema": 9}}).json()
    first = RawProblems.model_validate(newer).problems[0]
    assert (first["code"], first["field"]) == ("settings_invalid", ["schema"])


def rename_node_route_rewrites_references_and_refuses_a_taken_name(client: TestClient) -> None:
    workflow = research_workflow()
    summary = agent("summary", "Summary", "Short: {research}")
    workflow.nodes.insert(2, summary)
    workflow.wires.append(wire("research", "research", "summary", "research"))
    document = dump(workflow)
    url = "/api/workflow/rename-node"
    done = client.post(url, json={"workflow": document, "node": "research", "title": "Deep dive"})
    assert done.status_code == 200
    shown = ShownWorkflow.model_validate(done.json()["workflow"])
    assert shown.schema_version == 5
    node = next(n for n in shown.nodes if n.id == "summary")
    assert node.settings["user_prompt"] == "Short: {deep_dive}"
    taken = client.post(url, json={"workflow": document, "node": "research", "title": "Summary"})
    assert taken.status_code == 422
    problems = RawEnvelope.model_validate(taken.json()).error.problems
    assert [(p["code"], p["node"], p["field"]) for p in problems] == [
        ("duplicate_name", "research", ["title"])
    ]
