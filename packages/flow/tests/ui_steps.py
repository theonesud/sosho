import json
import os
import subprocess
import sys

from api_support import TOKEN
from fastapi.testclient import TestClient

HTML = {"Accept": "text/html"}
LOCAL = ("127.0.0.1", 50000)
SETTINGS_CHECK = (
    "import json;"
    "from sosho_flow.config import Settings;"
    "from sosho_flow.host_settings import HostSettings;"
    "print(json.dumps([Settings().api_token.get_secret_value(),"
    " Settings().port, HostSettings().api_base()]))"
)


def ui_routes_and_a_reload_serve_the_page_and_set_the_session(client: TestClient) -> TestClient:
    local = TestClient(client.app, client=LOCAL)
    for path in ("/", "/w/demo", "/w/demo?v=2&run=abc", "/unknown/page"):
        reply = local.get(path, headers=HTML)
        assert reply.status_code == 200, path
        assert "flow ui" in reply.text
    assert "sosho_session" in local.get("/").cookies
    assert local.get("/assets/app.js").status_code == 200
    return local


def api_routes_need_a_session_or_token(client: TestClient, local: TestClient) -> None:
    fresh = TestClient(client.app, client=LOCAL)
    for path in ("/workflows", "/api/workflows", "/runs/none", "/api/runs/none"):
        assert fresh.get(path, headers=HTML).status_code == 401, path
    assert local.get("/workflows").json() == local.get("/api/workflows").json()
    missing = local.get("/runs/none", headers=HTML)
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "not_found"
    assert local.get("/health").json()["status"] == "ok"


def session_cookie_cannot_write_without_an_allowed_origin(local: TestClient) -> None:
    body = {"id": "x", "name": "X"}
    assert local.post("/api/workflows", json=body).status_code == 403
    origin = {"Origin": "http://127.0.0.1:3000"}
    assert local.post("/api/workflows", json=body, headers=origin).status_code == 201
    bearer = {"Authorization": f"Bearer {TOKEN}"}
    assert local.post("/api/workflows", json=body, headers=bearer).status_code == 409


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


def settings_read_the_engine_names_and_ignore_the_flow_names() -> None:
    names = {"SOSHO_ENGINE_API_TOKEN", "SOSHO_ENGINE_PORT", "SOSHO_FLOW_PORT"}
    base = {key: value for key, value in os.environ.items() if key not in names}
    token = "t" * 20
    both = {**base, "SOSHO_ENGINE_API_TOKEN": token, "SOSHO_ENGINE_PORT": "3001"}
    flow_name = {**both, "SOSHO_FLOW_PORT": "4000"}
    assert read_settings(flow_name) == [token, 3001, "http://127.0.0.1:3001"]
    default = {**base, "SOSHO_ENGINE_API_TOKEN": token, "SOSHO_FLOW_PORT": "4000"}
    assert read_settings(default) == [token, 3000, "http://127.0.0.1:3000"]
