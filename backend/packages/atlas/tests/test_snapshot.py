import json
from pathlib import Path

from fastapi.testclient import TestClient

from backend.runtime.api import create_app
from backend.runtime.context import build as build_context
from backend.runtime.settings import Settings

TOKEN = "t" * 24
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def _client(folder: Path, atlas_dir: Path, web_dist: Path) -> TestClient:
    settings = Settings.model_validate(
        {
            "SOSHO_ENGINE_API_TOKEN": TOKEN,
            "db_url": f"sqlite:///{folder / 'workflow.sqlite'}",
            "runs_dir": folder / "runs",
            "web_dist": web_dist,
            "poll_seconds": 0.01,
            "atlas_data_dir": atlas_dir,
            "repo_root": folder,
        }
    )
    return TestClient(create_app(build_context(settings)), headers=AUTH)


def test_atlas_snapshot_and_ui_route(tmp_path: Path) -> None:
    atlas_dir = tmp_path / "atlas"
    web_dist = tmp_path / "dist"
    web_dist.mkdir()
    (web_dist / "index.html").write_text("<html><body>ok</body></html>", encoding="utf-8")

    with _client(tmp_path, atlas_dir, web_dist) as client:
        missing = client.get("/api/atlas/snapshot")
        assert missing.status_code == 404
        assert missing.json()["error"]["code"] == "atlas_snapshot_missing"

        atlas_dir.mkdir(parents=True, exist_ok=True)
        sample: dict[str, object] = {
            "meta": {"generated_at": "2026-01-01T00:00:00Z", "deep": False, "counts": {}}
        }
        (atlas_dir / "ui.json").write_text(json.dumps(sample), encoding="utf-8")

        found = client.get("/api/atlas/snapshot")
        assert found.status_code == 200
        assert found.json() == sample
        etag = found.headers.get("etag")
        assert etag

        not_modified = client.get("/api/atlas/snapshot", headers={"If-None-Match": etag})
        assert not_modified.status_code == 304
        assert not_modified.headers.get("etag") == etag

        updated: dict[str, object] = {
            "meta": {"generated_at": "2026-01-02T00:00:00Z", "deep": True, "counts": {}}
        }
        (atlas_dir / "ui.json").write_text(json.dumps(updated), encoding="utf-8")
        refreshed = client.get("/api/atlas/snapshot", headers={"If-None-Match": etag})
        assert refreshed.status_code == 200
        assert refreshed.json() == updated
        assert refreshed.headers.get("etag") != etag

        page = client.get("/atlas", headers={"Accept": "text/html"})
        assert page.status_code == 200
        assert "<html>" in page.text


def test_atlas_snippet_reads_bounded_lines_and_blocks_secrets(tmp_path: Path) -> None:
    atlas_dir = tmp_path / "atlas"
    web_dist = tmp_path / "dist"
    web_dist.mkdir()
    (web_dist / "index.html").write_text("<html><body>ok</body></html>", encoding="utf-8")
    src_dir = tmp_path / "backend"
    src_dir.mkdir()
    (src_dir / "demo.py").write_text("line1\nline2\nline3\nline4\n", encoding="utf-8")
    (tmp_path / ".env").write_text("SECRET=1\n", encoding="utf-8")

    with _client(tmp_path, atlas_dir, web_dist) as client:
        ok = client.get(
            "/api/atlas/snippet", params={"file": "backend/demo.py", "start": 2, "end": 3}
        )
        assert ok.status_code == 200
        assert ok.json() == {
            "file": "backend/demo.py",
            "start_line": 2,
            "end_line": 3,
            "total_lines": 4,
            "lines": ["line2", "line3"],
        }

        traversal = client.get("/api/atlas/snippet", params={"file": "../secret.txt"})
        assert traversal.status_code == 403
        assert traversal.json()["error"]["code"] == "atlas_snippet_forbidden"

        env_res = client.get("/api/atlas/snippet", params={"file": ".env"})
        assert env_res.status_code == 403
        assert env_res.json()["error"]["code"] == "atlas_snippet_forbidden"

        missing = client.get("/api/atlas/snippet", params={"file": "backend/missing.py"})
        assert missing.status_code == 404
        assert missing.json()["error"]["code"] == "atlas_snippet_missing"
