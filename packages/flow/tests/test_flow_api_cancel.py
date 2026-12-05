from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from api_support import create_and_save, error_of, list_workflow
from fastapi.testclient import TestClient
from sosho_flow import NodeRunRecord, run_cancel
from sosho_flow import service as flow_service
from sosho_flow.records import HumanRequest, RunRecord
from test_flow_api_admin import add_run, setup

__all__ = ["setup"]

NOW = datetime(2026, 12, 1, tzinfo=UTC)


class FakeDbos:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str, object]] = []
        self.states: dict[str, str] = {}
        self.children: dict[str, list[SimpleNamespace]] = {}

    async def cancel_workflow_async(self, workflow_id: str, *, cancel_children: bool) -> None:
        self.calls.append(("cancel", workflow_id, cancel_children))

    async def resume_workflow_async(
        self, workflow_id: str, *, queue_name: str | None = None
    ) -> None:
        self.calls.append(("resume", workflow_id, queue_name))

    async def list_workflows_async(
        self,
        *,
        workflow_ids: list[str] | None = None,
        parent_workflow_id: str | None = None,
        **_: object,
    ) -> list[SimpleNamespace]:
        if workflow_ids is not None:
            state = self.states.get(workflow_ids[0])
            return [] if state is None else [SimpleNamespace(status=state)]
        return self.children.get(parent_workflow_id or "", [])


@pytest.fixture
def dbos(monkeypatch: pytest.MonkeyPatch) -> FakeDbos:
    fake = FakeDbos()
    monkeypatch.setattr(run_cancel, "DBOS", fake)
    return fake


def done_node(run_id: str, node_id: str) -> NodeRunRecord:
    return NodeRunRecord(
        id=f"{run_id}:{node_id}:1",
        run_id=run_id,
        node_id=node_id,
        attempt=1,
        status="done",
        started_at=NOW,
        finished_at=NOW,
    )


def prepare(client: TestClient, active: flow_service.Service) -> None:
    create_and_save(client, list_workflow("alpha"))
    create_and_save(client, list_workflow("beta"))
    add_run(active.store, "r1", "alpha", "running")
    sub = RunRecord(
        id="s1",
        workflow_id="beta",
        version=1,
        status="running",
        parent_run_id="r1",
        parent_node_id="pack",
        started_at=NOW,
    )
    active.store.begin_run(sub)
    active.store.save_node_run(done_node("r1", "start"))
    request = HumanRequest(
        id="r1:pack:1",
        workflow_id="alpha",
        dbos_id="r1:pack:1",
        run_id="r1",
        node_id="pack",
        attempt=1,
        message="ask",
        created_at=NOW,
    )
    active.store.open_request(request)
    assert active.store.pending_requests("r1") != []


def test_cancel_records_the_run_nodes_sub_run_and_closes_the_request(
    setup: tuple[TestClient, flow_service.Service], dbos: FakeDbos
) -> None:
    client, active = setup
    prepare(client, active)
    assert client.post("/runs/s1/cancel").status_code == 409
    assert client.post("/runs/ghost/cancel").status_code == 404
    done = client.post("/runs/r1/cancel")
    assert done.status_code == 202
    assert dbos.calls == [("cancel", "r1", True)]
    assert done.json()["run"]["status"] == "cancelled"
    detail = client.get("/runs/r1").json()
    assert detail["run"]["error"] == run_cancel.RUN_CANCELLED
    assert detail["run"]["finished_at"] is not None
    nodes = {n["node_id"]: n for n in detail["node_runs"]}
    assert nodes["start"]["status"] == "done"
    for name in ("pack", "end"):
        assert nodes[name]["status"] == "not_run"
        assert nodes[name]["error"] == f"Node {name} did not finish {run_cancel.CANCEL_MARK}"
    assert nodes["pack"]["sub_run_id"] == "s1"
    sub = client.get("/runs/s1").json()
    assert sub["run"]["status"] == "cancelled"
    assert {n["node_id"] for n in sub["node_runs"]} == {"start", "pack", "end"}
    request = client.get("/human/requests/r1:pack:1").json()
    assert request["status"] == "cancelled"
    assert client.get("/human/requests").json() == []
    events = [(e.kind, e.node_id, e.status) for e in active.store.tree_events_after("r1", 0)]
    assert ("run_status", None, "cancelled") in events
    assert ("node_status", "end", "not_run") in events
    assert client.post("/runs/r1/cancel").status_code == 409
    assert error_of(client.post("/runs/r1/cancel").json()).code == "conflict"


def test_resume_reopens_a_cancelled_run_and_asks_the_person_again(
    setup: tuple[TestClient, flow_service.Service], dbos: FakeDbos
) -> None:
    client, active = setup
    prepare(client, active)
    assert client.post("/runs/r1/resume").status_code == 409
    client.post("/runs/r1/cancel")
    dbos.calls.clear()
    dbos.children["r1"] = [
        SimpleNamespace(workflow_id="r1:pack:1", status="CANCELLED", queue_name="q")
    ]
    dbos.children["r1:pack:1"] = [
        SimpleNamespace(workflow_id="s1", status="CANCELLED", queue_name=None)
    ]
    dbos.children["s1"] = [SimpleNamespace(workflow_id="x", status="SUCCESS", queue_name=None)]
    resumed = client.post("/runs/r1/resume")
    assert resumed.status_code == 202
    assert dbos.calls == [
        ("resume", "s1", None),
        ("resume", "r1:pack:1", "q"),
        ("resume", "r1", None),
    ]
    assert resumed.json()["run"]["status"] == "running"
    assert client.get("/runs/s1").json()["run"]["status"] == "running"
    detail = client.get("/runs/r1").json()
    assert detail["run"]["error"] is None
    assert detail["run"]["finished_at"] is None
    assert [n["node_id"] for n in detail["node_runs"]] == ["start"]
    pending = client.get("/human/requests").json()
    assert [r["id"] for r in pending] == ["r1:pack:1"]
    statuses = [e.status for e in active.store.events_after("r1", 0) if e.node_id == "pack"]
    assert statuses[-1] == "waiting"


def test_resume_also_restarts_a_run_that_ran_out_of_recovery_attempts(
    setup: tuple[TestClient, flow_service.Service], dbos: FakeDbos
) -> None:
    client, active = setup
    add_run(active.store, "r2", "alpha", "running")
    assert client.get("/runs/r2").json()["dbos_status"] is None
    dbos.states["r2"] = "MAX_RECOVERY_ATTEMPTS_EXCEEDED"
    assert client.get("/runs/r2").json()["dbos_status"] == "MAX_RECOVERY_ATTEMPTS_EXCEEDED"
    assert client.post("/runs/r2/resume").status_code == 202
    assert dbos.calls == [("resume", "r2", None)]
    add_run(active.store, "r3", "alpha", "done")
    assert client.post("/runs/r3/resume").status_code == 409
    assert client.post("/runs/ghost/resume").status_code == 404
