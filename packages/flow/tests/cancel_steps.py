from api_support import Json, create_and_save, run_in_app, wait_finished
from dbos import DBOS
from fastapi.testclient import TestClient
from human_scenarios import start, wait_pending
from human_stop_scenarios import gated_ask
from sosho_flow import run_cancel
from sosho_flow import service as flow_service
from sosho_flow.records import HumanRequest
from sqlalchemy import text
from sub_scenarios import start_run, wrap

EXHAUSTED = "MAX_RECOVERY_ATTEMPTS_EXCEEDED"


def cancel_records_the_run_nodes_sub_run_and_closes_the_request(
    client: TestClient,
) -> tuple[str, HumanRequest]:
    ask = gated_ask("ask_in")
    assert create_and_save(client, ask).status_code == 201
    assert create_and_save(client, wrap("outer_ask", ask)).status_code == 201
    run_id = start_run(client, "outer_ask", {"topic": "tea"})
    (request,) = wait_pending(client, run_id)
    assert client.post(f"/runs/{run_id}/resume").status_code == 409
    assert client.post(f"/runs/{request.run_id}/cancel").status_code == 409
    assert client.post("/runs/ghost/cancel").status_code == 404
    done = client.post(f"/runs/{run_id}/cancel")
    assert done.status_code == 202
    assert done.json()["run"]["status"] == "cancelled"
    detail = client.get(f"/runs/{run_id}").json()
    assert detail["run"]["error"] == run_cancel.RUN_CANCELLED
    assert detail["run"]["finished_at"] is not None
    nodes = {n["node_id"]: n for n in detail["node_runs"]}
    assert nodes["start"]["status"] == "done"
    assert nodes["sub"]["sub_run_id"] == request.run_id
    for name in ("sub", "end"):
        assert nodes[name]["status"] == "not_run"
        assert nodes[name]["error"] == f"Node {name} did not finish {run_cancel.CANCEL_MARK}"
    sub = client.get(f"/runs/{request.run_id}").json()
    assert sub["run"]["status"] == "cancelled"
    assert {n["node_id"] for n in sub["node_runs"]} == {"start", "gate", "late", "end"}
    assert client.get(f"/human/requests/{request.id}").json()["status"] == "cancelled"
    assert client.get("/human/requests").json() == []
    store = flow_service.current().store
    events = [(e.kind, e.node_id, e.status) for e in store.tree_events_after(run_id, 0)]
    assert ("run_status", None, "cancelled") in events
    assert ("node_status", "end", "not_run") in events
    assert client.post(f"/runs/{run_id}/cancel").status_code == 409
    return run_id, request


def resume_reopens_a_cancelled_run_and_asks_the_person_again(
    client: TestClient, run_id: str, request: HumanRequest
) -> None:
    resumed = client.post(f"/runs/{run_id}/resume")
    assert resumed.status_code == 202
    assert resumed.json()["run"]["status"] == "running"
    (again,) = wait_pending(client, run_id)
    assert (again.id, again.status) == (request.id, "pending")
    assert client.get(f"/runs/{request.run_id}").json()["run"]["status"] == "running"
    detail = client.get(f"/runs/{run_id}").json()
    assert detail["run"]["error"] is None
    assert detail["run"]["finished_at"] is None
    assert [n["node_id"] for n in detail["node_runs"]] == ["start"]
    go: Json = {"values": {"edit": "go"}}
    assert client.post(f"/human/requests/{again.id}/reply", json=go).status_code == 200
    (late,) = wait_pending(client, run_id)
    assert late.node_id == "late"
    fin: Json = {"values": {"edit": "fin"}}
    assert client.post(f"/human/requests/{late.id}/reply", json=fin).status_code == 200
    finished = wait_finished(client, run_id)
    assert (finished.run.status, finished.run.outputs) == ("done", {"x": "fin"})
    assert client.post(f"/runs/{run_id}/resume").status_code == 409
    assert client.post("/runs/ghost/resume").status_code == 404


def resume_restarts_a_run_that_ran_out_of_recovery_attempts(client: TestClient) -> None:
    run_id = start(client, "retry_flow", True)
    (request,) = wait_pending(client, run_id)
    assert client.get(f"/runs/{run_id}").json()["dbos_status"] is None
    run_in_app(client, lambda: DBOS.cancel_workflow_async(run_id, cancel_children=True))
    engine = flow_service.current().store.engine
    set_state = text("UPDATE workflow_status SET status = :state WHERE workflow_uuid = :id")
    with engine.begin() as conn:
        conn.execute(set_state, {"state": EXHAUSTED, "id": run_id})
    assert client.get(f"/runs/{run_id}").json()["dbos_status"] == EXHAUSTED
    assert client.post(f"/runs/{run_id}/resume").status_code == 202
    values: Json = {"values": {"edit": "ok", "count": 2}}
    assert client.post(f"/human/requests/{request.id}/reply", json=values).status_code == 200
    assert wait_finished(client, run_id).run.status == "done"
