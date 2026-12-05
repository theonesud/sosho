from pathlib import Path

from fastapi.testclient import TestClient

from backend.runtime.api import create_app
from backend.runtime.context import build as build_context
from backend.runtime.settings import Settings

TOKEN = "t" * 24
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def workflow_settings(token: str = TOKEN, **fields: object) -> Settings:
    return Settings.model_validate({"SOSHO_ENGINE_API_TOKEN": token, **fields})


def make_client(folder: Path, web_dist: Path) -> TestClient:
    settings = workflow_settings(
        db_url=f"sqlite:///{folder / 'workflow.sqlite'}",
        runs_dir=folder / "runs",
        web_dist=web_dist,
        poll_seconds=0.01,
    )
    return TestClient(create_app(build_context(settings)), headers=AUTH)
