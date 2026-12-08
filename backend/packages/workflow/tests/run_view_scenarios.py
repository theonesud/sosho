from pathlib import Path

from api_support import wait_finished
from fastapi.testclient import TestClient
from human_scenarios import start, wait_pending

from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.paths import run_folder

API = "/api/workflow"


def waiting_runs(client: TestClient, workflow_id: str) -> int:
    items = client.get(f"{API}/workflows").json()
    return next(item["waiting_runs"] for item in items if item["id"] == workflow_id)


def a_run_waits_for_a_person_and_finishes_with_outputs_and_a_stop_reason(
    client: TestClient,
) -> str:
    run_id = start(client, "view_a")
    (request,) = wait_pending(client, run_id)
    assert waiting_runs(client, "view_a") == 1
    running = client.get(f"{API}/runs/{run_id}").json()
    assert running["stop_reason"] is None
    assert running["failed_node"] is None
    values = {"topic": "tea!", "count": 3}
    client.post(f"{API}/human/requests/{request.id}/reply", json={"values": values})
    done = wait_finished(client, run_id)
    assert done.run.status == "done"
    shown = client.get(f"{API}/runs/{run_id}").json()
    assert shown["outputs"] == {"topic": "tea!", "result": "3"}
    assert shown["failed_node"] is None
    assert shown["stop_reason"] == {"code": "completed", "error": None}
    assert shown["tokens"]["total"]["total_tokens"] == 0
    assert shown["tokens"]["nodes"] == {}
    nodes = {node["id"]: node for node in shown["workflow"]["nodes"]}
    assert [port["name"] for port in nodes["ask"]["inputs"]] == ["topic"]
    assert [port["name"] for port in nodes["end"]["outputs"]] == ["topic", "result"]
    assert waiting_runs(client, "view_a") == 0
    return run_id


def a_rejected_run_names_its_stop_reason(client: TestClient) -> None:
    run_id = start(client, "view_b")
    (request,) = wait_pending(client, run_id)
    assert waiting_runs(client, "view_b") == 1
    client.post(f"{API}/human/requests/{request.id}/reject")
    wait_finished(client, run_id)
    shown = client.get(f"{API}/runs/{run_id}").json()
    assert shown["stop_reason"] == {"code": "rejected", "error": "stopped by person"}
    assert waiting_runs(client, "view_b") == 0


def the_run_folder_routes_list_and_serve_files_and_refuse_paths_outside(
    client: TestClient, run_id: str, outside: Path
) -> None:
    runs_dir = engine_context.current().settings.runs_dir
    folder = run_folder(runs_dir, run_id)
    (folder / "sub").mkdir(parents=True)
    (folder / "note.txt").write_text("hello")
    (folder / "sub" / "data.json").write_text("{}")
    (outside / "secret.txt").write_text("secret")
    (folder / "leak.txt").symlink_to(outside / "secret.txt")
    (folder / "alias.txt").symlink_to(folder / "note.txt")
    listed = client.get(f"{API}/runs/{run_id}/files")
    assert listed.status_code == 200
    files = listed.json()
    assert [f["path"] for f in files] == ["alias.txt", "note.txt", "sub/data.json"]
    note = next(f for f in files if f["path"] == "note.txt")
    assert (note["name"], note["size"], note["media_type"]) == ("note.txt", 5, "text/plain")
    assert note["modified_at"]
    found = next(f for f in files if f["path"] == "sub/data.json")
    assert found["media_type"] == "application/json"
    served = client.get(f"{API}/runs/{run_id}/files/note.txt")
    assert (served.status_code, served.text) == (200, "hello")
    assert client.get(f"{API}/runs/{run_id}/files/sub/data.json").text == "{}"
    assert client.get(f"{API}/runs/{run_id}/files/alias.txt").text == "hello"
    assert client.get(f"{API}/runs/{run_id}/files/leak.txt").status_code == 422
    (folder.parent / "other.txt").write_text("other")
    sibling = client.get(f"{API}/runs/{run_id}/files/%2e%2e%2fother.txt")
    assert sibling.status_code == 422
    assert sibling.json()["error"]["code"] == "path_refused"
    assert client.get(f"{API}/runs/{run_id}/files/%2fetc%2fhostname").status_code == 422
    assert client.get(f"{API}/runs/{run_id}/files/sub").status_code == 404
    assert client.get(f"{API}/runs/{run_id}/files/none.txt").status_code == 404
    assert client.get(f"{API}/runs/none/files").status_code == 404
