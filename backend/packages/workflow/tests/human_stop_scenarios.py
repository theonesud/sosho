from api_support import Json, create_and_save, read_events, run_in_app, wait_finished
from fastapi.testclient import TestClient
from human_scenarios import wait_pending
from runner_support import build, end_node, start_node, wire

from backend.common.clock import utc_now
from backend.database.workflow.records import HumanRequest
from backend.packages.workflow.domain.nodes import HumanField, HumanNode, HumanSettings, Workflow
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.types import TextType
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.human_reply import repair_replies
from backend.routes.workflow.runs import RunRef

TEXT = TextType()


FIELD = {"a": "x", "b": "y"}


def two_asks(workflow_id: str) -> Workflow:
    def ask(node_id: str) -> HumanNode:
        settings = HumanSettings(
            message="Check {topic}",
            fields=[HumanField(name=FIELD[node_id], type=TEXT, prefill="topic")],
            allow_reject=True,
        )
        return HumanNode(id=node_id, settings=settings)

    nodes = [
        start_node(Port(name="topic", type=TEXT)),
        ask("a"),
        ask("b"),
        end_node(),
    ]
    wires = [
        wire("start", "topic", "a", "topic"),
        wire("start", "topic", "b", "topic"),
        wire("a", "x", "end", "x"),
        wire("b", "y", "end", "y"),
    ]
    return build(workflow_id, nodes, wires)


def start_two(client: TestClient, workflow_id: str) -> tuple[str, dict[str, HumanRequest]]:
    assert create_and_save(client, two_asks(workflow_id)).status_code == 201
    inputs: Json = {"topic": "tea"}
    started = client.post(f"/api/workflow/workflows/{workflow_id}/runs", json={"inputs": inputs})
    assert started.status_code == 202
    run_id = RunRef.model_validate(started.json()).run_id
    found = wait_pending(client, run_id, 2)
    return run_id, {r.node_id: r for r in found}


def reject_cancels_the_other_pending_request(client: TestClient) -> None:
    run_id, asks = start_two(client, "human_d")
    assert client.post(f"/api/workflow/human/requests/{asks['a'].id}/reject").status_code == 200
    detail = wait_finished(client, run_id)
    assert (detail.run.status, detail.run.error) == ("stopped", "stopped by person")
    found = {r.node_id: r for r in detail.node_runs}
    assert (found["a"].status, found["a"].error) == ("stopped", "Rejected by person")
    assert (found["b"].status, found["b"].error) == ("not_run", "Run stopped by person")
    assert found["end"].status == "not_run"
    other = client.get(f"/api/workflow/human/requests/{asks['b'].id}").json()
    assert other["status"] == "cancelled"
    assert client.get("/api/workflow/human/requests").json() == []
    late: Json = {"values": {"y": "x"}}
    assert (
        client.post(f"/api/workflow/human/requests/{asks['b'].id}/reply", json=late).status_code
        == 409
    )
    assert client.post(f"/api/workflow/human/requests/{asks['b'].id}/reject").status_code == 409
    events = read_events(client, run_id)
    assert [e.status for e in events if e.node_id == "b"] == ["waiting", "not_run"]


def model_a_crash_by_claiming_without_send(
    client: TestClient, request: HumanRequest, text: str
) -> None:
    values: Json = {FIELD[request.node_id]: text}
    assert engine_context.current().store.answer_request(request.id, "replied", values, utc_now())


def lost_send_is_repaired_once(client: TestClient) -> None:
    run_id, asks = start_two(client, "human_e")
    model_a_crash_by_claiming_without_send(client, asks["a"], "a!")
    model_a_crash_by_claiming_without_send(client, asks["b"], "b!")
    assert client.get(f"/api/workflow/runs/{run_id}").json()["run"]["status"] == "running"
    assert run_in_app(client, lambda: repair_replies(run_id)) == 2
    detail = wait_finished(client, run_id)
    assert (detail.run.status, detail.run.outputs) == ("done", {"x": "a!", "y": "b!"})
    assert run_in_app(client, lambda: repair_replies(run_id)) == 0
    statuses = [e.status for e in read_events(client, run_id) if e.node_id in ("a", "b")]
    assert sorted(statuses) == ["done", "done", "waiting", "waiting"]


def same_reply_again_repairs_a_claimed_request(client: TestClient) -> None:
    run_id, asks = start_two(client, "human_f")
    model_a_crash_by_claiming_without_send(client, asks["a"], "a!")
    url = f"/api/workflow/human/requests/{asks['a'].id}/reply"
    other: Json = {"values": {"x": "zzz"}}
    assert client.post(url, json=other).status_code == 409
    same: Json = {"values": {"x": "a!"}}
    assert client.post(url, json=same).status_code == 409
    reply_b: Json = {"values": {"y": "b?"}}
    assert (
        client.post(f"/api/workflow/human/requests/{asks['b'].id}/reply", json=reply_b).status_code
        == 200
    )
    detail = wait_finished(client, run_id)
    assert (detail.run.status, detail.run.outputs) == ("done", {"x": "a!", "y": "b?"})


def gated_ask(workflow_id: str) -> Workflow:
    def ask(node_id: str, source: str) -> HumanNode:
        settings = HumanSettings(
            message="Check {" + source + "}",
            fields=[HumanField(name="edit", type=TEXT, prefill=source)],
            allow_reject=True,
        )
        return HumanNode(id=node_id, settings=settings)

    nodes = [
        start_node(Port(name="topic", type=TEXT)),
        ask("gate", "topic"),
        ask("late", "edit"),
        end_node(),
    ]
    wires = [
        wire("start", "topic", "gate", "topic"),
        wire("gate", "edit", "late", "edit"),
        wire("late", "edit", "end", "edit"),
    ]
    return build(workflow_id, nodes, wires)


def request_that_opens_after_a_stop_is_not_opened(client: TestClient) -> None:
    assert create_and_save(client, gated_ask("human_g")).status_code == 201
    inputs: Json = {"topic": "tea"}
    started = client.post("/api/workflow/workflows/human_g/runs", json={"inputs": inputs})
    run_id = RunRef.model_validate(started.json()).run_id
    (gate,) = wait_pending(client, run_id)
    store = engine_context.current().store
    store.mark_stopping(run_id)
    assert store.is_stopping(run_id)
    reply: Json = {"values": {"edit": "go"}}
    assert (
        client.post(f"/api/workflow/human/requests/{gate.id}/reply", json=reply).status_code == 200
    )
    detail = wait_finished(client, run_id)
    assert (detail.run.status, detail.run.error) == ("stopped", "stopped by person")
    found = {r.node_id: r for r in detail.node_runs}
    assert (found["late"].status, found["late"].error) == ("not_run", "Run stopped by person")
    assert found["end"].status == "not_run"
    assert store.read_request(f"{run_id}:late:1") is None
    assert client.get("/api/workflow/human/requests").json() == []
    assert not store.is_stopping(run_id)
    events = read_events(client, run_id)
    assert [e.status for e in events if e.node_id == "late"] == ["not_run"]
