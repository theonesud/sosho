import logging

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sosho_engine.api.errors import install_error_handlers
from sosho_engine.errors import ConflictError, VersionConflictError

LEAK = "secret-detail-from-the-database"


def _client() -> TestClient:
    app = FastAPI()
    install_error_handlers(app)

    @app.get("/boom")
    async def boom() -> None:
        raise RuntimeError(LEAK)

    @app.get("/conflict")
    async def conflict() -> None:
        raise ConflictError("busy")

    @app.get("/stale")
    async def stale() -> None:
        raise VersionConflictError("wf", 7)

    return TestClient(app, raise_server_exceptions=False)


def test_an_uncaught_exception_returns_the_envelope_and_logs_the_traceback(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.ERROR):
        response = _client().get("/boom")
    assert response.status_code == 500
    assert response.json() == {
        "error": {"code": "internal_error", "message": "internal error", "issues": []}
    }
    assert LEAK not in response.text
    assert any(
        record.exc_info is not None and LEAK in str(record.exc_info[1]) for record in caplog.records
    )


def test_current_version_is_sent_only_for_version_conflicts() -> None:
    client = _client()
    plain = client.get("/conflict")
    assert plain.status_code == 409
    assert "current_version" not in plain.json()["error"]
    stale = client.get("/stale")
    assert stale.status_code == 409
    assert stale.json()["error"]["current_version"] == 7
