from api_support import create_and_save, error_of, list_workflow, wait_finished
from fastapi.testclient import TestClient
from human_scenarios import start, wait_pending
from sosho_flow import service as flow_service
from sosho_flow import workflow_delete
from sosho_flow.run_folder import run_folder
from sub_scenarios import start_run, wrap


def rename_changes_the_name_and_rejects_bad_requests(client: TestClient) -> None:
    done = client.patch("/workflows/alpha", json={"name": "Renamed"})
    assert done.status_code == 200
    assert done.json()["name"] == "Renamed"
    assert done.json()["latest_version"] == 3
    assert client.get("/workflows/alpha").json()["name"] == "Renamed"
    missing = client.patch("/workflows/nope", json={"name": "x"})
    assert missing.status_code == 404
    assert error_of(missing.json()).code == "not_found"
    assert client.patch("/workflows/alpha", json={"name": "n" * 201}).status_code == 422
    assert client.patch("/workflows/alpha", json={"name": ""}).status_code == 422


def delete_is_refused_while_a_run_is_waiting_then_allowed(client: TestClient) -> str:
    run_id = start(client, "gate_flow", True)
    (request,) = wait_pending(client, run_id)
    refused = client.delete("/workflows/gate_flow")
    assert refused.status_code == 409
    assert error_of(refused.json()).message == workflow_delete.ACTIVE_MESSAGE
    assert client.get("/workflows/gate_flow").status_code == 200
    assert client.get(f"/runs/{run_id}").status_code == 200
    assert client.post(f"/human/requests/{request.id}/reject").status_code == 200
    return run_id


def run_a_workflow_with_a_sub_run(client: TestClient) -> str:
    assert create_and_save(client, list_workflow("leaf")).status_code == 201
    assert create_and_save(client, wrap("holder", list_workflow("leaf"))).status_code == 201
    run_id = start_run(client, "holder", {"topic": "tea"})
    assert wait_finished(client, run_id).run.status == "done"
    return run_id


def run_list_is_newest_first_top_level_only_and_filterable(
    client: TestClient, newest_first: list[str], stopped: str
) -> None:
    listed = client.get("/runs").json()
    assert [run["id"] for run in listed] == newest_first
    assert all(run["parent_run_id"] is None for run in listed)
    page = client.get("/runs", params={"limit": 1, "offset": 1}).json()
    assert [run["id"] for run in page] == [newest_first[1]]
    only = client.get("/runs", params={"status": "stopped"}).json()
    assert [run["id"] for run in only] == [stopped]
    done = client.get("/runs", params={"status": "done"}).json()
    assert [run["id"] for run in done] == [i for i in newest_first if i != stopped]
    assert client.get("/runs", params={"status": "bogus"}).status_code == 422
    assert client.get("/runs", params={"limit": 201}).status_code == 422
    assert client.get("/runs", params={"limit": 0}).status_code == 422


def delete_removes_workflow_versions_runs_and_folders(
    client: TestClient, doomed_run: str, kept_run: str
) -> None:
    runs_dir = flow_service.current().settings.runs_dir
    folders = [run_folder(runs_dir, name) for name in (doomed_run, kept_run)]
    for folder in folders:
        folder.mkdir(parents=True)
        (folder / "out.txt").write_text("x")
    assert client.delete("/workflows/beta").status_code == 204
    assert client.get("/workflows/beta").status_code == 404
    assert flow_service.current().workflows.list_versions("beta") == []
    assert client.get(f"/runs/{doomed_run}").status_code == 404
    assert client.get(f"/runs/{kept_run}").status_code == 200
    assert [folder.exists() for folder in folders] == [False, True]
    assert client.delete("/workflows/beta").status_code == 404
