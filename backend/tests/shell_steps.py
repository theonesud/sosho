import json
import os
import subprocess
import sys

from fastapi.testclient import TestClient

from backend.common.paths import REPO_ROOT
from backend.tests.shell_support import AUTH, TOKEN

HTML = {"Accept": "text/html"}
LOCAL = ("127.0.0.1", 50000)
SETTINGS_CHECK = (
    f"import sys; sys.path.insert(0, {str(REPO_ROOT)!r});"
    "import json;"
    "from backend.runtime.settings import Settings;"
    "from backend.packages.workflow.host.settings import HostSettings;"
    "print(json.dumps([Settings().api_token.get_secret_value(),"
    " Settings().port, HostSettings().api_base()]))"
)


def ui_routes_and_a_reload_serve_the_page_and_set_the_session(client: TestClient) -> TestClient:
    local = TestClient(client.app, client=LOCAL)
    for path in ("/", "/workflow/w/demo", "/workflow/w/demo?v=2&run=abc", "/unknown/page"):
        reply = local.get(path, headers=HTML)
        assert reply.status_code == 200, path
        assert "workflow ui" in reply.text
    assert "sosho_session" in local.get("/").cookies
    assert local.get("/assets/app.js").status_code == 200
    return local


def api_routes_need_a_session_or_token(client: TestClient, local: TestClient) -> None:
    fresh = TestClient(client.app, client=LOCAL)
    for path in ("/api/workflow/workflows", "/api/workflow/runs/none"):
        assert fresh.get(path, headers=HTML).status_code == 401, path
    assert local.get("/api/workflow/workflows").status_code == 200
    missing = local.get("/api/workflow/runs/none", headers=HTML)
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "not_found"
    assert local.get("/health").json()["status"] == "ok"


def session_cookie_cannot_write_without_an_allowed_origin(local: TestClient) -> None:
    body = {"id": "x", "name": "X"}
    assert local.post("/api/workflow/workflows", json=body).status_code == 403
    origin = {"Origin": "http://127.0.0.1:3000"}
    assert local.post("/api/workflow/workflows", json=body, headers=origin).status_code == 201
    bearer = {"Authorization": f"Bearer {TOKEN}"}
    assert local.post("/api/workflow/workflows", json=body, headers=bearer).status_code == 409


def untrusted_client_gets_no_session_cookie(client: TestClient) -> None:
    other = TestClient(client.app)
    assert "sosho_session" not in other.get("/").cookies


def read_settings(env: dict[str, str]) -> list[object]:
    done = subprocess.run(  # noqa: S603
        [sys.executable, "-I", "-c", SETTINGS_CHECK],
        env=env,
        capture_output=True,
        text=True,
        check=True,
        timeout=60,
    )
    values: list[object] = json.loads(done.stdout)
    return values


def settings_read_the_engine_names_and_ignore_the_workflow_names() -> None:
    names = {"SOSHO_ENGINE_API_TOKEN", "SOSHO_ENGINE_PORT", "SOSHO_WORKFLOW_PORT"}
    base = {key: value for key, value in os.environ.items() if key not in names}
    token = "t" * 20
    both = {**base, "SOSHO_ENGINE_API_TOKEN": token, "SOSHO_ENGINE_PORT": "3001"}
    workflow_name = {**both, "SOSHO_WORKFLOW_PORT": "4000"}
    assert read_settings(workflow_name) == [token, 3001, "http://127.0.0.1:3001"]
    default = {**base, "SOSHO_ENGINE_API_TOKEN": token, "SOSHO_WORKFLOW_PORT": "4000"}
    assert read_settings(default) == [token, 3000, "http://127.0.0.1:3000"]


def error_envelope_and_body_limit_use_one_shape(client: TestClient) -> None:
    missing = client.get("/api/workflow/workflows/ghost")
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "not_found")
    invalid = client.post("/api/workflow/workflows", json={"id": "!", "name": ""})
    assert (invalid.status_code, invalid.json()["error"]["code"]) == (422, "validation_error")
    created = client.post("/api/workflow/workflows", json={"id": "shell", "name": "Shell"})
    assert created.status_code == 201
    assert created.json()["latest_version"] == 1
    first = client.get("/api/workflow/workflows/shell/versions/1").json()["workflow"]
    assert [(n["id"], n["type"], n["title"]) for n in first["nodes"]] == [
        ("start", "start", "Start"),
        ("end", "end", "End"),
    ]
    assert first["wires"] == []
    again = client.post("/api/workflow/workflows", json={"id": "shell", "name": "Shell"})
    assert (again.status_code, again.json()["error"]["code"]) == (409, "conflict")
    big = client.post(
        "/api/workflow/workflows", content=b"x", headers={"Content-Length": "9999999"}
    )
    assert (big.status_code, big.json()["error"]["code"]) == (413, "payload_too_large")
    assert client.delete("/api/workflow/workflows/shell").status_code == 204


def delete_created_workflow(local: TestClient) -> None:
    assert local.delete("/api/workflow/workflows/x", headers=AUTH).status_code == 204
