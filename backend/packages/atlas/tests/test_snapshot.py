import json
import shutil
import subprocess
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


def test_atlas_multi_repo_registry(tmp_path: Path) -> None:
    atlas_dir = tmp_path / "atlas"
    web_dist = tmp_path / "dist"
    web_dist.mkdir()
    (web_dist / "index.html").write_text("<html><body>ok</body></html>", encoding="utf-8")

    with _client(tmp_path, atlas_dir, web_dist) as client:
        repos = client.get("/api/atlas/repos")
        assert repos.status_code == 200
        assert len(repos.json()["repos"]) == 1
        assert repos.json()["repos"][0]["id"] == "default"
        assert repos.json()["repos"][0]["graph_path"].endswith("ui.json")
        assert "data_dir" in repos.json()["repos"][0]

        bad_repo = client.post("/api/atlas/repos", json={"path": str(tmp_path / "missing")})
        assert bad_repo.status_code == 400

        ext_repo_dir = tmp_path / "external-proj"
        ext_repo_dir.mkdir()
        added = client.post("/api/atlas/repos", json={"path": str(ext_repo_dir), "scan": False})
        assert added.status_code == 200
        ext_id = added.json()["id"]
        assert added.json()["is_default"] is False
        assert added.json()["graph_path"].endswith("ui.json")
        assert "data_dir" in added.json()

        ext_snap_dir = atlas_dir / "repos" / ext_id
        ext_snap_dir.mkdir(parents=True, exist_ok=True)
        ext_sample: dict[str, object] = {
            "meta": {"generated_at": "2026-01-03T00:00:00Z", "deep": False, "counts": {}}
        }
        (ext_snap_dir / "ui.json").write_text(json.dumps(ext_sample), encoding="utf-8")

        ext_found = client.get(f"/api/atlas/snapshot?repo={ext_id}")
        assert ext_found.status_code == 200
        assert ext_found.json() == ext_sample

        removed = client.delete(f"/api/atlas/repos/{ext_id}")
        assert removed.status_code == 200
        assert client.get(f"/api/atlas/snapshot?repo={ext_id}").status_code == 404


def _git(cwd: Path, git_bin: str, *args: str) -> str:
    return subprocess.run(  # noqa: S603
        [git_bin, *args], cwd=cwd, check=True, capture_output=True, text=True
    ).stdout.strip()


def test_atlas_saved_snapshots_history_routes(tmp_path: Path) -> None:
    atlas_dir = tmp_path / "atlas"
    web_dist = tmp_path / "dist"
    web_dist.mkdir()
    (web_dist / "index.html").write_text("<html><body>ok</body></html>", encoding="utf-8")

    git_bin = shutil.which("git")
    assert git_bin is not None
    _git(tmp_path, git_bin, "init")
    _git(tmp_path, git_bin, "config", "user.name", "Test User")
    _git(tmp_path, git_bin, "config", "user.email", "test@example.com")
    (tmp_path / "app.py").write_text("x = 1\n", encoding="utf-8")
    _git(tmp_path, git_bin, "add", "app.py")
    _git(tmp_path, git_bin, "commit", "-m", "initial commit")
    sha = _git(tmp_path, git_bin, "rev-parse", "HEAD")

    with _client(tmp_path, atlas_dir, web_dist) as client:
        snap_dir = atlas_dir / "snapshots" / sha
        snap_dir.mkdir(parents=True, exist_ok=True)
        snap_ui: dict[str, object] = {
            "meta": {"generated_at": "2026-12-17T00:00:00Z", "deep": True, "counts": {}}
        }
        (snap_dir / "ui.json").write_text(json.dumps(snap_ui), encoding="utf-8")

        listed = client.get("/api/atlas/snapshots")
        assert listed.status_code == 200
        commits = listed.json()["commits"]
        assert len(commits) == 1
        assert commits[0]["id"] == sha
        assert commits[0]["subject"] == "initial commit"
        assert commits[0]["is_head"] is True
        assert commits[0]["cached"] is True

        fetched = client.get(f"/api/atlas/snapshots/{sha}")
        assert fetched.status_code == 200
        assert fetched.json() == snap_ui

        assert client.get("/api/atlas/snapshots/bad:id").status_code == 400
