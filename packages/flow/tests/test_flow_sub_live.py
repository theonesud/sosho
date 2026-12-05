import os
import uuid
from collections.abc import Iterator

import httpx
import pytest
from api_support import dump, list_workflow
from sosho_flow import RunDetail
from sub_scenarios import wrap

from tests.conftest import container_env, require_service

FLOW_URL = os.environ.get("SOSHO_ENGINE_URL", "http://127.0.0.1:3000")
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


def save_new(live: httpx.Client, workflow_id: str, body: dict[str, object]) -> None:
    created = live.post("/workflows", json={"id": workflow_id, "name": workflow_id})
    assert created.status_code == 201, created.text
    saved = live.post(f"/workflows/{workflow_id}/versions", json=body)
    assert saved.status_code == 201, saved.text
    assert saved.json()["problems"] == []


def test_workflow_node_runs_a_sub_workflow_on_the_live_api(live: httpx.Client) -> None:
    suffix = uuid.uuid4().hex[:10]
    inner = list_workflow(f"inner_{suffix}")
    save_new(live, inner.id, {"workflow": dump(inner), "base_version": 0})
    outer = wrap(f"outer_{suffix}", inner)
    save_new(live, outer.id, {"workflow": dump(outer), "base_version": 0})
    started = live.post(f"/workflows/{outer.id}/runs", json={"inputs": {"topic": "tea"}})
    assert started.status_code == 202, started.text
    run_id = started.json()["run_id"]
    with live.stream("GET", f"/runs/{run_id}/events", timeout=60) as response:
        text = "".join(response.iter_text())
    detail = RunDetail.model_validate(live.get(f"/runs/{run_id}").json())
    assert detail.run.status == "done", detail.run.error
    assert detail.run.outputs == {"items": ["tea"]}
    sub = next(r for r in detail.node_runs if r.node_id == "sub")
    assert sub.sub_run_id is not None
    inner_run = RunDetail.model_validate(live.get(f"/runs/{sub.sub_run_id}").json())
    assert (inner_run.run.parent_run_id, inner_run.run.status) == (run_id, "done")
    assert f'"run_id":"{sub.sub_run_id}"' in text.replace(" ", "")
    top = live.get(f"/workflows/{inner.id}/runs").json()
    assert top == []
    listed = live.get(f"/workflows/{inner.id}/runs", params={"include_sub_runs": True}).json()
    assert [r["id"] for r in listed] == [sub.sub_run_id]
