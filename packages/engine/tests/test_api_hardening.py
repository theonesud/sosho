import asyncio
from pathlib import Path

import pytest
from engine_support import AUTH, TOKEN, Api, base_settings, dig, make_runtime
from fastapi.testclient import TestClient
from flows import draft, edge, tool, trigger, unique
from pydantic import JsonValue
from sosho_engine import lifecycle, runtime
from sosho_engine.api import app as api_app
from sosho_engine.api.app import create_app
from sosho_engine.runtime import RateLimiter, Runtime
from sosho_engine.settings import Settings
from sosho_engine.store.repository import Store

HOOK_HEADERS = "X-Sosho-Token"


def _hook(api: Api) -> tuple[str, str]:
    nodes: list[JsonValue] = [trigger(mode="webhook"), tool("a", "echo", value=1)]
    wid = unique("hard")
    created = api.post("/workflows", {"id": wid, "name": wid})
    assert created.status == 201
    assert api.post(f"/workflows/{wid}/versions", draft(nodes, [edge("start", "a")])).status == 201
    return wid, str(dig(api.get(f"/workflows/{wid}/triggers").body, "webhooks", 0, "token"))


def test_wrong_tokens_do_not_use_the_webhook_rate_limit(api: Api) -> None:
    wid, token = _hook(api)
    for _ in range(70):
        assert api.post_as(f"/webhooks/{wid}/start", {}, {HOOK_HEADERS: "bad"}).status == 404
    assert api.post_as(f"/webhooks/{wid}/start", {}, {HOOK_HEADERS: token}).status == 202


def test_rate_limiter_forgets_keys_that_have_no_recent_hits() -> None:
    now = [0.0]
    limiter = RateLimiter(2, 60.0, lambda: now[0])
    limiter.allow("a")
    limiter.allow("b")
    now[0] = 61.0
    limiter.allow("c")
    assert len(limiter) == 1


def test_a_failed_reconcile_still_shuts_the_runtime_down(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    closed: list[bool] = []

    async def launch(*args: object) -> None:
        del args

    async def shutdown(active: object) -> None:
        del active
        closed.append(True)

    async def reconcile() -> None:
        raise RuntimeError("reconcile failed")

    monkeypatch.setattr(lifecycle, "launch", launch)
    monkeypatch.setattr(lifecycle, "shutdown", shutdown)
    monkeypatch.setattr(api_app, "reconcile_triggers", reconcile)
    app = create_app(make_runtime(tmp_path / "e.sqlite"))
    with pytest.raises(RuntimeError, match="reconcile failed"), TestClient(app):
        pass
    assert closed == [True]


def test_a_failed_launch_destroys_dbos_and_closes_the_store(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    events: list[str] = []

    class FakeDbos:
        def __init__(self, config: object) -> None:
            del config

        @staticmethod
        def listen_queues(names: object) -> None:
            del names

        @staticmethod
        def launch() -> None:
            raise RuntimeError("launch failed")

        @staticmethod
        def destroy() -> None:
            events.append("destroy")

    active = make_runtime(tmp_path / "l.sqlite")
    monkeypatch.setattr(lifecycle, "DBOS", FakeDbos)

    def install(installed: Runtime) -> None:
        del installed

    def close(self: Store) -> None:
        del self
        events.append("close")

    monkeypatch.setattr(runtime, "install", install)
    monkeypatch.setattr(Store, "close", close)
    with pytest.raises(RuntimeError, match="launch failed"):
        asyncio.run(lifecycle.launch(active, lifecycle.engine_queues()))
    assert events == ["destroy", "close"]


def test_only_the_exact_configured_origins_are_trusted(client: TestClient) -> None:
    body: dict[str, JsonValue] = {"draft": {}}
    local = TestClient(client.app, client=("127.0.0.1", 50000))
    local.get("/")
    other_port = {"Origin": "http://127.0.0.1:9999"}
    assert local.post("/validate", json=body, headers=other_port).status_code == 403
    assert (
        local.post("/validate", json=body, headers={"Origin": "http://127.0.0.1:8123"}).status_code
        != 403
    )
    preflight = {"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"}
    assert "access-control-allow-origin" not in client.options("/health", headers=preflight).headers


def test_cors_allows_only_the_headers_that_auth_reads(client: TestClient) -> None:
    preflight = {
        "Origin": "http://localhost:5173",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Authorization",
    }
    allowed = client.options("/validate", headers=preflight).headers["access-control-allow-headers"]
    assert HOOK_HEADERS.lower() not in allowed.lower()
    assert "Authorization" in allowed


def test_an_identifier_with_a_trailing_newline_is_refused(api: Api) -> None:
    response = api.post("/workflows", {"id": "wf\n", "name": "n"})
    assert response.status == 422
    assert dig(response.body, "error", "code") == "validation_error"


def _shape(body: JsonValue) -> set[str]:
    error = dig(body, "error")
    assert isinstance(error, dict)
    return set(error)


def test_every_error_uses_one_envelope(api: Api, client: TestClient) -> None:
    missing = api.get("/workflows/nothere")
    assert (missing.status, dig(missing.body, "error", "code")) == (404, "not_found")
    assert _shape(missing.body) == {"code", "message", "issues"}
    assert dig(missing.body, "error", "issues") == []
    route = api.get("/nope")
    assert (route.status, dig(route.body, "error", "code")) == (404, "not_found")
    invalid = api.post("/workflows", {})
    assert (invalid.status, dig(invalid.body, "error", "code")) == (422, "validation_error")
    assert dig(invalid.body, "error", "issues", 0, "loc") == ["body", "id"]
    denied = client.get("/nodes")
    assert (denied.status_code, dig(denied.json(), "error", "code")) == (401, "unauthorized")
    huge = client.post("/validate", content=b"x" * 2_000_000, headers=AUTH)
    assert (huge.status_code, dig(huge.json(), "error", "code")) == (413, "payload_too_large")


def test_spec_and_version_conflicts_use_the_envelope(api: Api) -> None:
    wid, _ = _hook(api)
    stale = api.post(f"/workflows/{wid}/versions", {**draft([trigger()], []), "base_version": 0})
    assert stale.status == 409
    assert dig(stale.body, "error", "code") == "version_conflict"
    assert dig(stale.body, "error", "current_version") == 1
    bad = api.post(f"/workflows/{wid}/versions", draft([trigger()], [edge("start", "ghost")]))
    assert (bad.status, dig(bad.body, "error", "code")) == (422, "spec_invalid")
    assert dig(bad.body, "error", "issues", 0, "code") == "dangling_edge"


def test_an_unknown_schedule_action_is_unprocessable_and_delete_has_one_route(api: Api) -> None:
    assert api.post("/schedules/wf.x.y/bogus").status == 422
    assert api.send("DELETE", "/schedules/wf.x.y").status == 404


def test_settings_origins_are_exact_and_loopback_only() -> None:
    settings = Settings.model_validate({"api_token": TOKEN, "port": 8123})
    assert "http://127.0.0.1:8123" in settings.origins()
    assert all(origin.startswith("http://") for origin in settings.origins())
    assert base_settings(Path("x.sqlite")).origins() == settings.origins()


def _off_loop() -> bool:
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return True
    return False


def test_the_index_check_runs_off_the_event_loop(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[bool] = []
    real = Path.is_file

    def is_file(self: Path) -> bool:
        if self.name == "index.html":
            seen.append(_off_loop())
        return real(self)

    monkeypatch.setattr(Path, "is_file", is_file)
    assert client.get("/").status_code == 200
    assert seen == [True]


def test_shutdown_destroys_dbos_off_the_event_loop(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[bool] = []

    class FakeDbos:
        @staticmethod
        def destroy() -> None:
            seen.append(_off_loop())

    monkeypatch.setattr(lifecycle, "DBOS", FakeDbos)

    def close(self: Store) -> None:
        del self

    monkeypatch.setattr(Store, "close", close)
    asyncio.run(lifecycle.shutdown(make_runtime(tmp_path / "s.sqlite")))
    assert seen == [True]
