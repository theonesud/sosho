from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from api_support import TOKEN, create_and_save, error_of, list_workflow
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sosho_flow import RunRecord, runtime, workflow_delete
from sosho_flow import service as flow_service
from sosho_flow.api.app import create_app
from sosho_flow.config import Settings
from sosho_flow.records import RunStatus
from sosho_flow.run_folder import run_folder
from sosho_flow.store import FlowStore

START = datetime(2026, 12, 1, tzinfo=UTC)


@pytest.fixture
def setup(tmp_path: Path) -> tuple[TestClient, flow_service.Service]:
    settings = Settings(
        db_url=f"sqlite:///{tmp_path / 'flow.sqlite'}",
        api_token=SecretStr(TOKEN),
        runs_dir=tmp_path / "runs",
    )
    active = flow_service.build(settings)
    active.store.create_tables()
    flow_service.install(active)
    runtime.install(active.store)
    headers = {"Authorization": f"Bearer {TOKEN}"}
    return TestClient(create_app(active), headers=headers), active


def add_run(
    store: FlowStore, run_id: str, workflow_id: str, status: RunStatus, minutes: int = 0
) -> None:
    record = RunRecord(
        id=run_id,
        workflow_id=workflow_id,
        version=1,
        status=status,
        started_at=START + timedelta(minutes=minutes),
    )
    store.begin_run(record)


def add_sub_run(store: FlowStore, run_id: str, parent: str, status: RunStatus) -> None:
    record = RunRecord(
        id=run_id,
        workflow_id="sub_flow",
        version=1,
        status=status,
        parent_run_id=parent,
        started_at=START + timedelta(9),
    )
    store.begin_run(record)


def test_rename_changes_the_name_and_rejects_bad_requests(
    setup: tuple[TestClient, flow_service.Service],
) -> None:
    client, _ = setup
    create_and_save(client, list_workflow("alpha"))
    done = client.patch("/workflows/alpha", json={"name": "Renamed"})
    assert done.status_code == 200
    assert done.json()["name"] == "Renamed"
    assert done.json()["latest_version"] == 1
    assert client.get("/workflows/alpha").json()["name"] == "Renamed"
    missing = client.patch("/workflows/nope", json={"name": "x"})
    assert missing.status_code == 404
    assert error_of(missing.json()).code == "not_found"
    assert client.patch("/workflows/alpha", json={"name": "n" * 201}).status_code == 422
    assert client.patch("/workflows/alpha", json={"name": ""}).status_code == 422


def test_delete_removes_workflow_versions_runs_and_folders(
    setup: tuple[TestClient, flow_service.Service], monkeypatch: pytest.MonkeyPatch
) -> None:
    client, active = setup
    forgotten: list[str] = []

    async def fake_forget(run_ids: list[str]) -> None:
        forgotten.extend(run_ids)

    monkeypatch.setattr(workflow_delete, "forget_dbos_rows", fake_forget)
    create_and_save(client, list_workflow("alpha"))
    create_and_save(client, list_workflow("beta"))
    add_run(active.store, "r1", "alpha", "done")
    add_sub_run(active.store, "s1", "r1", "failed")
    add_run(active.store, "b1", "beta", "done")
    folders = [run_folder(active.settings.runs_dir, name) for name in ("r1", "s1", "b1")]
    for folder in folders:
        folder.mkdir(parents=True)
        (folder / "out.txt").write_text("x")
    assert client.delete("/workflows/alpha").status_code == 204
    assert sorted(forgotten) == ["r1", "s1"]
    assert client.get("/workflows/alpha").status_code == 404
    assert active.workflows.list_versions("alpha") == []
    assert client.get("/runs/r1").status_code == 404
    assert client.get("/runs/s1").status_code == 404
    assert client.get("/runs/b1").status_code == 200
    assert [folder.exists() for folder in folders] == [False, False, True]
    assert client.delete("/workflows/alpha").status_code == 404


def test_delete_is_refused_while_a_run_or_sub_run_is_running(
    setup: tuple[TestClient, flow_service.Service], monkeypatch: pytest.MonkeyPatch
) -> None:
    client, active = setup

    async def fake_forget(run_ids: list[str]) -> None:
        raise AssertionError("nothing may be deleted")

    monkeypatch.setattr(workflow_delete, "forget_dbos_rows", fake_forget)
    create_and_save(client, list_workflow("alpha"))
    add_run(active.store, "r1", "alpha", "done")
    add_sub_run(active.store, "s1", "r1", "running")
    refused = client.delete("/workflows/alpha")
    assert refused.status_code == 409
    assert error_of(refused.json()).message == workflow_delete.ACTIVE_MESSAGE
    assert client.get("/workflows/alpha").status_code == 200
    assert client.get("/runs/r1").status_code == 200


def test_run_list_is_newest_first_top_level_only_and_filterable(
    setup: tuple[TestClient, flow_service.Service],
) -> None:
    client, active = setup
    add_run(active.store, "a", "alpha", "done", 1)
    add_run(active.store, "b", "beta", "failed", 3)
    add_run(active.store, "c", "alpha", "running", 2)
    add_sub_run(active.store, "sub", "a", "done")
    listed = client.get("/runs").json()
    assert [run["id"] for run in listed] == ["b", "c", "a"]
    page = client.get("/runs", params={"limit": 1, "offset": 1}).json()
    assert [run["id"] for run in page] == ["c"]
    done = client.get("/runs", params={"status": "done"}).json()
    assert [run["id"] for run in done] == ["a"]
    assert client.get("/runs", params={"status": "bogus"}).status_code == 422
    assert client.get("/runs", params={"limit": 201}).status_code == 422
    assert client.get("/runs", params={"limit": 0}).status_code == 422
