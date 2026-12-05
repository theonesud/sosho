import os
import time
import uuid
from collections.abc import Iterator

import httpx
import pytest
from api_support import dump
from runner_support import build, end_node, start_node, wire
from sosho_flow import HumanField, HumanNode, HumanSettings, NamedType, Port, RunDetail, TextType

from tests.conftest import container_env, require_service

FLOW_URL = os.environ.get("SOSHO_ENGINE_URL", "http://127.0.0.1:3000")
TEXT = TextType()
pytestmark = pytest.mark.integration


@pytest.fixture
def live() -> Iterator[httpx.Client]:
    require_service("flow-api", f"{FLOW_URL}/health")
    token = os.environ.get("SOSHO_ENGINE_API_TOKEN", "") or container_env(
        "flow-api", "SOSHO_ENGINE_API_TOKEN"
    )
    if not token:
        pytest.skip("The flow token is not set. Run make setup, then make up.")
    with httpx.Client(
        base_url=FLOW_URL, headers={"Authorization": f"Bearer {token}"}, timeout=30.0
    ) as client:
        yield client


def waiting_run(live: httpx.Client) -> tuple[str, str, list[dict[str, object]]]:
    workflow_id = f"human_{uuid.uuid4().hex[:12]}"
    ask = HumanNode(
        id="ask",
        settings=HumanSettings(
            message="Check {topic}", fields=[HumanField(name="edit", type=TEXT, prefill="topic")]
        ),
    )
    nodes = [
        start_node(Port(name="topic", type=TEXT)),
        ask,
        end_node(NamedType(name="edit", type=TEXT)),
    ]
    wires = [wire("start", "topic", "ask", "topic"), wire("ask", "edit", "end", "edit")]
    workflow = build(workflow_id, nodes, wires)
    assert live.post("/workflows", json={"id": workflow_id, "name": "human"}).status_code == 201
    body = {"workflow": dump(workflow), "base_version": 0}
    saved = live.post(f"/workflows/{workflow_id}/versions", json=body)
    assert saved.status_code == 201, saved.text
    assert saved.json()["problems"] == []
    started = live.post(f"/workflows/{workflow_id}/runs", json={"inputs": {"topic": "tea"}})
    assert started.status_code == 202, started.text
    run_id = started.json()["run_id"]
    pending: list[dict[str, object]] = []
    for _ in range(200):
        pending = live.get(f"/runs/{run_id}/human/requests").json()
        if pending:
            break
        time.sleep(0.1)
    return workflow_id, run_id, pending


def test_human_node_waits_for_a_reply_on_the_live_api(live: httpx.Client) -> None:
    _, run_id, pending = waiting_run(live)
    assert len(pending) == 1
    assert pending[0]["message"] == "Check tea"
    assert live.get(f"/runs/{run_id}").json()["run"]["status"] == "running"
    url = f"/human/requests/{pending[0]['id']}/reply"
    assert live.post(url, json={"values": {"edit": 5}}).status_code == 422
    assert live.post(url, json={"values": {"edit": "tea, hot"}}).status_code == 200
    assert live.post(url, json={"values": {"edit": "again"}}).status_code == 409
    with live.stream("GET", f"/runs/{run_id}/events", timeout=60) as response:
        "".join(response.iter_text())
    detail = RunDetail.model_validate(live.get(f"/runs/{run_id}").json())
    assert detail.run.status == "done", detail.run.error
    assert detail.run.outputs == {"edit": "tea, hot"}


def test_cancel_closes_the_waiting_request_and_resume_asks_again(live: httpx.Client) -> None:
    workflow_id, run_id, pending = waiting_run(live)
    assert len(pending) == 1
    request_url = f"/human/requests/{pending[0]['id']}"
    cancelled = live.post(f"/runs/{run_id}/cancel")
    assert cancelled.status_code == 202, cancelled.text
    detail = RunDetail.model_validate(cancelled.json())
    assert detail.run.status == "cancelled"
    assert detail.run.error == "Run cancelled by person"
    by_node = {r.node_id: r for r in detail.node_runs}
    assert by_node["start"].status == "done"
    for name in ("ask", "end"):
        assert by_node[name].status == "not_run"
        assert "cancelled the run" in (by_node[name].error or "")
    assert live.get(request_url).json()["status"] == "cancelled"
    assert live.get(f"/runs/{run_id}/human/requests").json() == []
    assert live.post(f"/runs/{run_id}/cancel").status_code == 409
    assert live.post(f"{request_url}/reply", json={"values": {"edit": "x"}}).status_code == 409
    assert live.delete(f"/workflows/{workflow_id}").status_code == 204
    assert live.get(f"/runs/{run_id}").status_code == 404
