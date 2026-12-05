import time

from api_support import (
    Json,
    create_and_save,
    error_of,
    read_events,
    wait_finished,
)
from fastapi.testclient import TestClient
from pydantic import TypeAdapter
from runner_support import build, convert, end_node, start_node, wire

from backend.database.workflow.records import HumanRequest, NodeRunRecord
from backend.packages.workflow.domain.nodes import HumanField, HumanNode, HumanSettings, Workflow
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.types import NamedType, NumberType, TextType
from backend.routes.workflow.runs import RunRef

TEXT = TextType()
REQUESTS = TypeAdapter(list[HumanRequest])


def human_workflow(workflow_id: str, allow_reject: bool) -> Workflow:
    ask = HumanNode(
        id="ask",
        settings=HumanSettings(
            message="Review {topic} please",
            fields=[
                HumanField(name="edit", type=TEXT, prefill="topic"),
                HumanField(name="count", type=NumberType()),
            ],
            allow_reject=allow_reject,
        ),
    )
    nodes = [
        start_node(Port(name="topic", type=TEXT), Port(name="num", type=NumberType())),
        ask,
        convert("conv", "number", "text"),
        convert("side", "number", "text"),
        end_node(
            NamedType(name="edit", type=TEXT),
            NamedType(name="count_text", type=TEXT),
            NamedType(name="side", type=TEXT),
        ),
    ]
    wires = [
        wire("start", "topic", "ask", "topic"),
        wire("start", "num", "side", "value"),
        wire("ask", "count", "conv", "value"),
        wire("ask", "edit", "end", "edit"),
        wire("conv", "result", "end", "count_text"),
        wire("side", "result", "end", "side"),
    ]
    return build(workflow_id, nodes, wires)


def start(client: TestClient, workflow_id: str, allow_reject: bool) -> str:
    assert create_and_save(client, human_workflow(workflow_id, allow_reject)).status_code == 201
    inputs: Json = {"topic": "tea", "num": 7}
    started = client.post(f"/api/workflow/workflows/{workflow_id}/runs", json={"inputs": inputs})
    assert started.status_code == 202
    return RunRef.model_validate(started.json()).run_id


def wait_pending(client: TestClient, run_id: str, count: int = 1) -> list[HumanRequest]:
    for _ in range(500):
        found = REQUESTS.validate_python(
            client.get(f"/api/workflow/runs/{run_id}/human/requests").json()
        )
        if len(found) >= count:
            return found
        time.sleep(0.02)
    raise AssertionError(f"Run {run_id} has no pending request.")


def statuses(client: TestClient, run_id: str, node_id: str) -> list[tuple[int | None, str]]:
    return [(e.attempt, e.status) for e in read_events(client, run_id) if e.node_id == node_id]


def reply_continues_the_run_and_a_rerun_asks_again(client: TestClient) -> None:
    run_id = start(client, "human_a", True)
    (request,) = wait_pending(client, run_id)
    assert request.id == f"{run_id}:ask:1"
    assert (request.workflow_id, request.dbos_id) == ("human_a", request.id)
    assert (request.run_id, request.node_id, request.allow_reject) == (run_id, "ask", True)
    assert request.message == "Review tea please"
    assert [(f.name, f.type, f.value) for f in request.fields] == [
        ("edit", TEXT.model_dump(mode="json"), "tea"),
        ("count", NumberType().model_dump(mode="json"), None),
    ]
    assert REQUESTS.validate_python(client.get("/api/workflow/human/requests").json()) == [request]
    one = client.get(f"/api/workflow/human/requests/{request.id}")
    assert HumanRequest.model_validate(one.json()) == request
    assert client.get("/api/workflow/human/requests/none").status_code == 404
    assert client.get("/api/workflow/runs/none/human/requests").status_code == 404

    url = f"/api/workflow/human/requests/{request.id}/reply"
    wrong = client.post(url, json={"values": {"edit": 5, "count": "x"}})
    assert wrong.status_code == 422
    body = wrong.json()["error"]
    assert body["code"] == "reply_invalid"
    assert body["problems"] == [
        "value.edit: expected text",
        "value.count: expected a finite number",
    ]
    assert client.post(url, json={"values": {"edit": "a"}}).status_code == 422
    extra = client.post(url, json={"values": {"edit": "a", "count": 1, "more": 1}})
    assert extra.status_code == 422
    assert client.get(f"/api/workflow/runs/{run_id}").json()["run"]["status"] == "running"
    assert len(wait_pending(client, run_id)) == 1

    done = client.post(url, json={"values": {"edit": "tea!", "count": 3}})
    assert done.status_code == 200
    answered = HumanRequest.model_validate(done.json())
    assert (answered.status, answered.values) == ("replied", {"edit": "tea!", "count": 3})
    assert client.post(url, json={"values": {"edit": "b", "count": 4}}).status_code == 409
    assert client.post(f"/api/workflow/human/requests/{request.id}/reject").status_code == 409
    detail_done = wait_finished(client, run_id)
    assert detail_done.run.status == "done"
    assert detail_done.run.outputs == {"edit": "tea!", "count_text": "3", "side": "7"}
    ask = next(r for r in detail_done.node_runs if r.node_id == "ask")
    assert (ask.status, ask.outputs, ask.inputs) == (
        "done",
        {"edit": "tea!", "count": 3},
        {"topic": "tea"},
    )
    assert statuses(client, run_id, "ask") == [(1, "waiting"), (1, "done")]
    assert client.get("/api/workflow/human/requests").json() == []
    rerun_asks_again(client, run_id)


def rerun_asks_again(client: TestClient, run_id: str) -> None:
    again = client.post(f"/api/workflow/runs/{run_id}/nodes/ask/rerun")
    assert again.status_code == 202
    second = HumanRequest.model_validate(again.json())
    assert (second.attempt, second.status, second.id) == (2, "pending", f"{run_id}:ask:2")
    assert second.fields[0].value == "tea"
    values: Json = {"edit": "z", "count": 1}
    reply = client.post(f"/api/workflow/human/requests/{second.id}/reply", json={"values": values})
    assert reply.status_code == 200
    later: list[Json] = []
    for _ in range(500):
        runs = client.get(f"/api/workflow/runs/{run_id}").json()["node_runs"]
        later = [r for r in runs if r["node_id"] == "ask" and r["attempt"] == 2]
        if later:
            break
        time.sleep(0.02)
    record = NodeRunRecord.model_validate(later[0])
    assert (record.status, record.outputs) == ("done", values)


def reject_stops_the_run_and_marks_unstarted_nodes_not_run(client: TestClient) -> None:
    run_id = start(client, "human_b", True)
    (request,) = wait_pending(client, run_id)
    rejected = client.post(f"/api/workflow/human/requests/{request.id}/reject")
    assert rejected.status_code == 200
    assert HumanRequest.model_validate(rejected.json()).status == "rejected"
    assert client.post(f"/api/workflow/human/requests/{request.id}/reject").status_code == 409
    late: Json = {"values": {"edit": "a", "count": 1}}
    assert (
        client.post(f"/api/workflow/human/requests/{request.id}/reply", json=late).status_code
        == 409
    )
    detail = wait_finished(client, run_id)
    assert (detail.run.status, detail.run.error) == ("stopped", "stopped by person")
    found = {r.node_id: r for r in detail.node_runs}
    assert (found["ask"].status, found["ask"].error) == ("stopped", "Rejected by person")
    assert {n: found[n].status for n in ("start", "side", "conv", "end")} == {
        "start": "done",
        "side": "done",
        "conv": "not_run",
        "end": "not_run",
    }
    events = read_events(client, run_id)
    assert [(e.attempt, e.status) for e in events if e.node_id == "ask"] == [
        (1, "waiting"),
        (1, "stopped"),
    ]
    last = [(e.kind, e.status) for e in events if e.node_id is None][-1]
    assert last == ("run_status", "stopped")
    assert {e.node_id for e in events if e.status == "not_run"} == {"conv", "end"}


def reject_is_refused_when_not_allowed(client: TestClient) -> None:
    run_id = start(client, "human_c", False)
    (request,) = wait_pending(client, run_id)
    assert not request.allow_reject
    refused = client.post(f"/api/workflow/human/requests/{request.id}/reject")
    assert refused.status_code == 409
    assert error_of(refused.json()).code == "conflict"
    assert len(wait_pending(client, run_id)) == 1
    values: Json = {"values": {"edit": "ok", "count": 2}}
    assert (
        client.post(f"/api/workflow/human/requests/{request.id}/reply", json=values).status_code
        == 200
    )
    assert wait_finished(client, run_id).run.status == "done"
