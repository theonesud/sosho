from collections.abc import Callable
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
    wait_attempt_done,
    wait_finished,
)
from code_scenarios import (
    nodes_use_exact_versions_and_braces_make_no_inputs,
    parse_does_not_save,
    save_versions_list_read_and_catalog,
)
from dbos import DBOS
from fastapi.testclient import TestClient
from human_scenarios import (
    reject_is_refused_when_not_allowed,
    reject_stops_the_run_and_marks_unstarted_nodes_not_run,
    reply_continues_the_run_and_a_rerun_asks_again,
)
from human_stop_scenarios import (
    lost_send_is_repaired_once,
    reject_cancels_the_other_pending_request,
    request_that_opens_after_a_stop_is_not_opened,
    same_reply_again_repairs_a_claimed_request,
)
from pydantic import TypeAdapter
from rerun_scenarios import rerun_returns_at_once_streams_events_and_refuses_a_second
from sosho_flow import RerunStarted, RunRecord, ScheduleMethod, WebhookMethod, ticker
from sosho_flow import service as flow_service
from sosho_flow.api.runs import RunRef
from sosho_flow.api.workflows import SaveResponse
from sosho_flow.catalog import LibraryItem, Prompt, Role, Skill
from sosho_flow.checks import Checked
from sosho_flow.workflow_store import VersionRecord, WorkflowSummary
from sub_scenarios import (
    failures_name_the_inner_node_and_a_bad_sub_workflow_never_starts,
    nested_runs_wire_outputs_stream_events_list_and_rerun,
    reject_inside_stops_the_parent_and_cancels_other_sub_runs,
    update_available_is_reported_by_save_and_check,
)

MINUTE = datetime(2026, 12, 4, 4, 30, tzinfo=UTC)
LIBRARY = TypeAdapter(list[LibraryItem])
ROLES = TypeAdapter(list[Role])
SKILLS = TypeAdapter(list[Skill])
PROMPTS = TypeAdapter(list[Prompt])
RUNS = TypeAdapter(list[RunRecord])


def save_conflict_problems_and_check(client: TestClient) -> None:
    assert client.get("/workflows", headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert client.get("/health", headers={"Authorization": ""}).json()["status"] == "ok"
    workflow = list_workflow("alpha")
    response = create_and_save(client, workflow)
    assert response.status_code == 201
    first = SaveResponse.model_validate(response.json())
    assert (first.version, first.problems) == (1, [])
    assert set(first.derived) == {"start", "pack", "end"}
    assert [p.name for p in first.derived["pack"].inputs] == ["item1"]
    assert client.post("/workflows", json={"id": "alpha", "name": "x"}).status_code == 409

    stale = save(client, workflow, 0)
    assert stale.status_code == 409
    assert (error_of(stale.json()).code, error_of(stale.json()).current_version) == (
        "version_conflict",
        1,
    )

    workflow.wires[1] = workflow.wires[1].model_copy(update={"from_port": "ghost"})
    broken = save(client, workflow, 1)
    assert broken.status_code == 201
    assert "broken_wire" in codes(SaveResponse.model_validate(broken.json()).problems)
    checked = Checked.model_validate(
        client.post("/check", json={"workflow": dump(workflow)}).json()
    )
    assert "broken_wire" in codes(checked.problems)
    assert set(checked.derived) == {"start", "pack", "end"}
    garbage = client.post("/check", json={"workflow": {"id": "alpha", "nodes": 3}})
    assert codes(Checked.model_validate(garbage.json()).problems) == {"settings_invalid"}
    empty = save(client, workflow.model_copy(update={"nodes": []}), 2)
    assert empty.status_code == 201
    assert "start_count" in codes(SaveResponse.model_validate(empty.json()).problems)

    listed = client.get("/workflows/alpha/versions").json()
    assert [row["version"] for row in listed] == [1, 2, 3]
    assert datetime.fromisoformat(listed[0]["created_at"]) == first.created_at
    stamps = [datetime.fromisoformat(row["created_at"]) for row in listed]
    assert stamps == sorted(stamps)
    assert WorkflowSummary.model_validate(client.get("/workflows/alpha").json()).latest_version == 3
    assert VersionRecord.model_validate(client.get("/workflows/alpha/latest").json()).version == 3
    original = VersionRecord.model_validate(client.get("/workflows/alpha/versions/1").json())
    assert original.workflow.wires[1].from_port == "list"
    assert client.get("/workflows/alpha/versions/9").status_code == 404
    assert client.get("/workflows/ghost/latest").status_code == 404
    assert client.post("/workflows/alpha/versions", json={"workflow": 5}).status_code == 422


def catalog_lists_library_roles_skills_prompts_and_tools(client: TestClient) -> None:
    library = {
        item.id: item for item in LIBRARY.validate_python(client.get("/catalog/library").json())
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
    assert library["make_list"].settings_schema["required"] == ["item_type", "count"]
    assert [p.name for p in library["make_list"].example_outputs] == ["list"]
    roles = {r.name: r for r in ROLES.validate_python(client.get("/catalog/roles").json())}
    assert (roles["decision"].direct, roles["main"].direct) == (True, False)
    assert roles["main"].description
    skills = SKILLS.validate_python(client.get("/catalog/skills").json())
    assert [(s.name, s.description) for s in skills] == [("demo", "A demo skill.")]
    prompts = {
        p.name: p.text for p in PROMPTS.validate_python(client.get("/catalog/prompts").json())
    }
    assert set(prompts) == {"coder", "researcher", "summarizer"}
    assert all("{" not in text and text for text in prompts.values())
    assert roles["local-uncensored"].concurrency == 1
    assert client.get("/catalog/tools").json() == []
    stored = '[{"name": "bash", "description": "Run a command."}]'
    flow_service.current().store.save_catalog("tools", stored, datetime.now(UTC))
    assert client.get("/catalog/tools").json() == [
        {"name": "bash", "description": "Run a command."}
    ]
    assert client.get("/catalog/tools", headers={"Authorization": "x"}).status_code == 401


def run_streams_events_refuses_bad_input_and_reruns_a_node(client: TestClient) -> None:
    assert create_and_save(client, list_workflow("beta")).status_code == 201
    started = client.post("/workflows/beta/runs", json={"inputs": {"topic": "tea"}})
    assert started.status_code == 202
    run_id = RunRef.model_validate(started.json()).run_id
    live = read_events(client, run_id)
    detail = wait_finished(client, run_id)
    assert (detail.run.status, detail.run.outputs) == ("done", {"items": ["tea"]})
    assert {n.node_id for n in detail.node_runs} == {"start", "pack", "end"}
    replay = read_events(client, run_id)
    assert replay == live
    assert [e.seq for e in replay] == sorted(e.seq for e in replay)
    pack = [(e.status, e.outputs) for e in replay if e.node_id == "pack"]
    assert pack == [("running", {}), ("done", {"list": ["tea"]})]
    run_events = [(e.kind, e.status) for e in replay if e.node_id is None]
    assert run_events == [("run_status", "running"), ("run_status", "done")]
    assert all(e.started_at or e.finished_at for e in replay)

    bad = client.post("/workflows/beta/runs", json={"inputs": {"other": 1}})
    assert bad.status_code == 422
    assert {i.port for i in error_of(bad.json()).inputs} == {"topic", "other"}
    assert client.post("/workflows/beta/runs", json={"version": 7}).status_code == 404
    broken = list_workflow("beta")
    broken.wires[1] = broken.wires[1].model_copy(update={"from_port": "ghost"})
    assert save(client, broken, 1).status_code == 201
    refused = client.post("/workflows/beta/runs", json={"version": 2, "inputs": {"topic": "x"}})
    assert refused.status_code == 422
    assert "broken_wire" in codes(error_of(refused.json()).problems)

    again = client.post(f"/runs/{run_id}/nodes/pack/rerun")
    assert again.status_code == 202
    started_again = RerunStarted.model_validate(again.json())
    assert started_again == RerunStarted(node_run_id=f"{run_id}:pack:2", attempt=2)
    wait_attempt_done(client, run_id, "pack", 2)
    later = read_events(client, run_id, replay[-1].seq)
    assert [(e.node_id, e.attempt, e.status) for e in later] == [
        ("pack", 2, "running"),
        ("pack", 2, "done"),
    ]
    assert client.post(f"/runs/{run_id}/nodes/ghost/rerun").status_code == 422
    assert client.post("/runs/none/nodes/pack/rerun").status_code == 404
    assert client.get("/runs/none").status_code == 404
    listed = RUNS.validate_python(client.get("/workflows/beta/runs").json())
    assert [r.id for r in listed] == [run_id]


def webhook_starts_a_run_and_a_second_workflow_cannot_take_the_path(client: TestClient) -> None:
    hooked = list_workflow("hooked", WebhookMethod(path="incoming"))
    assert SaveResponse.model_validate(create_and_save(client, hooked).json()).problems == []
    started = client.post("/hooks/incoming", json={"topic": "rain"})
    assert started.status_code == 202
    finished = wait_finished(client, RunRef.model_validate(started.json()).run_id)
    assert finished.run.outputs == {"items": ["rain"]}
    assert client.post("/hooks/incoming", json={"topic": 5}).status_code == 422
    assert client.post("/hooks/incoming", content=b"[1]").status_code == 400
    assert client.post("/hooks/nothing", json={}).status_code == 404
    assert client.post("/hooks/incoming", headers={"Authorization": ""}).status_code == 401

    rival = list_workflow("rival", WebhookMethod(path="incoming"))
    saved = SaveResponse.model_validate(create_and_save(client, rival).json())
    assert codes(saved.problems) == {"webhook_conflict"}
    conflict = Checked.model_validate(client.post("/check", json={"workflow": dump(rival)}).json())
    assert "webhook_conflict" in codes(conflict.problems)
    assert client.post("/hooks/incoming", json={"topic": "x"}).status_code == 409
    moved = list_workflow("rival", WebhookMethod(path="elsewhere"))
    assert SaveResponse.model_validate(save(client, moved, 1).json()).problems == []
    assert client.post("/hooks/incoming", json={"topic": "x"}).status_code == 202


async def tick() -> None:
    handle = await DBOS.start_workflow_async(ticker.schedule_tick, MINUTE, None)
    await handle.get_result()


def schedule_starts_a_due_run_once(client: TestClient) -> None:
    method = ScheduleMethod(cron="30 4 * * *", values={"topic": "dawn"})
    saved = create_and_save(client, list_workflow("timed", method))
    assert SaveResponse.model_validate(saved.json()).problems == []
    quiet = run_in_app(client, lambda: ticker.start_due(datetime(2026, 12, 4, 4, 31, tzinfo=UTC)))
    assert quiet == []
    first = run_in_app(client, lambda: ticker.start_due(MINUTE))
    second = run_in_app(client, lambda: ticker.start_due(MINUTE))
    assert len(first) == 1
    assert second == first
    run_in_app(client, tick)
    detail = wait_finished(client, first[0])
    assert detail.run.outputs == {"items": ["dawn"]}
    listed = RUNS.validate_python(client.get("/workflows/timed/runs").json())
    assert [r.id for r in listed] == first
    events = read_events(client, first[0])
    assert [e.status for e in events if e.node_id is None] == ["running", "done"]


SCENARIOS: dict[str, Callable[[TestClient], None]] = {
    "human_reply": reply_continues_the_run_and_a_rerun_asks_again,
    "human_reject": reject_stops_the_run_and_marks_unstarted_nodes_not_run,
    "human_refused": reject_is_refused_when_not_allowed,
    "human_cancel": reject_cancels_the_other_pending_request,
    "human_late": request_that_opens_after_a_stop_is_not_opened,
    "sub_nested": nested_runs_wire_outputs_stream_events_list_and_rerun,
    "sub_failure": failures_name_the_inner_node_and_a_bad_sub_workflow_never_starts,
    "sub_reject": reject_inside_stops_the_parent_and_cancels_other_sub_runs,
    "sub_update": update_available_is_reported_by_save_and_check,
    "human_repair": lost_send_is_repaired_once,
    "human_repair_again": same_reply_again_repairs_a_claimed_request,
    "code_parse": parse_does_not_save,
    "code_library": save_versions_list_read_and_catalog,
    "code_nodes": nodes_use_exact_versions_and_braces_make_no_inputs,
    "save": save_conflict_problems_and_check,
    "catalog": catalog_lists_library_roles_skills_prompts_and_tools,
    "rerun_async": rerun_returns_at_once_streams_events_and_refuses_a_second,
    "run": run_streams_events_refuses_bad_input_and_reruns_a_node,
    "webhook": webhook_starts_a_run_and_a_second_workflow_cannot_take_the_path,
    "schedule": schedule_starts_a_due_run_once,
}
