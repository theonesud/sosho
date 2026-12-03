import os
import uuid
from collections.abc import Iterator

import httpx
import pytest
from api_support import dump, list_workflow, parse_events
from sosho_flow import EventRecord

from tests.conftest import container_env, require_service

FLOW_URL = os.environ.get("SOSHO_FLOW_URL", "http://127.0.0.1:3100")
TIMEOUT = 30.0

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def live() -> Iterator[httpx.Client]:
    require_service("flow-api", f"{FLOW_URL}/health")
    token = os.environ.get("SOSHO_ENGINE_API_TOKEN", "") or container_env(
        "flow-api", "SOSHO_FLOW_API_TOKEN"
    )
    if not token:
        pytest.skip("The flow token is not set. Run make setup, then make up.")
    headers = {"Authorization": f"Bearer {token}"}
    with httpx.Client(base_url=FLOW_URL, headers=headers, timeout=TIMEOUT) as client:
        yield client


def _events(client: httpx.Client, run_id: str, last: int = 0) -> list[EventRecord]:
    headers = {"Last-Event-ID": str(last)} if last else {}
    with client.stream("GET", f"/runs/{run_id}/events", headers=headers) as response:
        assert response.status_code == 200
        return parse_events("".join(response.iter_text()))


def test_live_service_saves_runs_streams_and_reruns_on_postgres(live: httpx.Client) -> None:
    assert live.get("/workflows", headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert {p["name"] for p in live.get("/catalog/prompts").json()} == {
        "coder",
        "researcher",
        "summarizer",
    }
    assert "main" in {r["name"] for r in live.get("/catalog/roles").json()}
    assert live.get("/catalog/skills").json()

    workflow_id = f"live_{uuid.uuid4().hex[:12]}"
    workflow = list_workflow(workflow_id)
    assert live.post("/workflows", json={"id": workflow_id, "name": "live"}).status_code == 201
    saved = live.post(
        f"/workflows/{workflow_id}/versions", json={"workflow": dump(workflow), "base_version": 0}
    )
    assert saved.status_code == 201
    assert saved.json()["problems"] == []
    stale = live.post(
        f"/workflows/{workflow_id}/versions", json={"workflow": dump(workflow), "base_version": 0}
    )
    assert stale.status_code == 409
    assert stale.json()["error"]["current_version"] == 1

    started = live.post(f"/workflows/{workflow_id}/runs", json={"inputs": {"topic": "tea"}})
    assert started.status_code == 202
    run_id = started.json()["run_id"]
    events = _events(live, run_id)
    detail = live.get(f"/runs/{run_id}").json()
    assert detail["run"]["status"] == "done"
    assert detail["run"]["outputs"] == {"items": ["tea"]}
    assert [(e.node_id, e.status) for e in events if e.node_id == "pack"] == [
        ("pack", "running"),
        ("pack", "done"),
    ]
    last = events[-1]
    assert (last.kind, last.status, last.outputs) == ("run_status", "done", {"items": ["tea"]})

    again = live.post(f"/runs/{run_id}/nodes/pack/rerun")
    assert again.status_code == 202
    assert (again.json()["attempt"], again.json()["outputs"]) == (2, {"list": ["tea"]})
    later = _events(live, run_id, last.seq)
    assert [(e.attempt, e.status) for e in later] == [(2, "running"), (2, "done")]
    assert [r["id"] for r in live.get(f"/workflows/{workflow_id}/runs").json()] == [run_id]
