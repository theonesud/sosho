from pathlib import Path

import pytest
from api_support import TOKEN, flow_settings
from fastapi.testclient import TestClient
from sosho_flow import runtime
from sosho_flow import service as flow_service
from sosho_flow.api.app import create_app
from sosho_flow.config import Settings
from sosho_flow.host_settings import HostSettings

HTML = {"Accept": "text/html"}


@pytest.fixture
def client(tmp_path: Path) -> TestClient:
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html>flow ui</html>")
    (dist / "assets" / "app.js").write_text("console.log(1)")
    settings = flow_settings(
        db_url=f"sqlite:///{tmp_path / 'flow.sqlite'}", runs_dir=tmp_path / "runs", web_dist=dist
    )
    active = flow_service.build(settings)
    active.store.create_tables()
    flow_service.install(active)
    runtime.install(active.store)
    return TestClient(create_app(active), client=("127.0.0.1", 50000))


def test_ui_routes_and_a_reload_serve_the_page_and_set_the_session(client: TestClient) -> None:
    for path in ("/", "/w/demo", "/w/demo?v=2&run=abc", "/unknown/page"):
        reply = client.get(path, headers=HTML)
        assert reply.status_code == 200, path
        assert "flow ui" in reply.text
    assert "sosho_session" in client.get("/").cookies
    assert client.get("/assets/app.js").status_code == 200


def test_api_routes_do_not_return_the_page_and_need_a_session_or_token(client: TestClient) -> None:
    fresh = TestClient(client.app, client=("127.0.0.1", 50000))
    for path in ("/workflows", "/api/workflows", "/runs/none", "/api/runs/none"):
        assert fresh.get(path, headers=HTML).status_code == 401, path
    client.get("/")
    assert client.get("/workflows").json() == client.get("/api/workflows").json()
    missing = client.get("/runs/none", headers=HTML)
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "not_found"
    assert client.get("/health").json()["status"] == "ok"


def test_session_cookie_cannot_write_without_an_allowed_origin(client: TestClient) -> None:
    client.get("/")
    body = {"id": "x", "name": "X"}
    assert client.post("/api/workflows", json=body).status_code == 403
    origin = {"Origin": "http://127.0.0.1:3000"}
    assert client.post("/api/workflows", json=body, headers=origin).status_code != 403
    bearer = {"Authorization": f"Bearer {TOKEN}"}
    assert client.post("/api/workflows", json=body, headers=bearer).status_code != 403


def test_untrusted_client_gets_no_session_cookie(client: TestClient) -> None:
    other = TestClient(client.app)
    assert "sosho_session" not in other.get("/").cookies


def test_settings_read_the_engine_names_and_ignore_the_flow_names(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SOSHO_ENGINE_API_TOKEN", "t" * 20)
    monkeypatch.setenv("SOSHO_ENGINE_PORT", "3001")
    monkeypatch.setenv("SOSHO_FLOW_PORT", "4000")
    assert Settings().api_token.get_secret_value() == "t" * 20
    assert Settings().port == 3001
    assert HostSettings().api_base() == "http://127.0.0.1:3001"
    monkeypatch.delenv("SOSHO_ENGINE_PORT")
    assert Settings().port == 3000
    assert HostSettings().api_base() == "http://127.0.0.1:3000"
