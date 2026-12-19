import json
import socket
from pathlib import Path

from fastapi.testclient import TestClient

from backend.packages.atlas.service import MIGRATION_MARKER, list_repos, migrate_legacy_data
from backend.packages.atlas.tests.host_support import init_repo
from backend.runtime.api import create_app
from backend.runtime.context import build as build_context
from backend.runtime.settings import Settings

TOKEN = "t" * 24
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def test_forwarder_reports_unavailable_service_and_keeps_ui_pages(tmp_path: Path) -> None:
    web_dist = tmp_path / "dist"
    web_dist.mkdir()
    (web_dist / "index.html").write_text("<html><body>ok</body></html>", encoding="utf-8")
    settings = Settings.model_validate(
        {
            "SOSHO_ENGINE_API_TOKEN": TOKEN,
            "db_url": f"sqlite:///{tmp_path / 'workflow.sqlite'}",
            "runs_dir": tmp_path / "runs",
            "web_dist": web_dist,
            "poll_seconds": 0.01,
            "SOSHO_ATLAS_SERVICE_URL": f"http://127.0.0.1:{_free_port()}",
            "SOSHO_ATLAS_SERVICE_TOKEN": "s" * 24,
        }
    )
    with TestClient(create_app(build_context(settings)), headers=AUTH) as client:
        for method, path in (("GET", "/atlas/repos"), ("GET", "/atlas/browse?path=/")):
            down = client.request(method, "/api" + path)
            assert down.status_code == 503
            assert down.json()["error"]["code"] == "atlas_service_unavailable"
            assert "make up" in down.json()["error"]["message"]
        page = client.get("/atlas", headers={"Accept": "text/html"})
        assert page.status_code == 200
        assert "<html>" in page.text


def _graph(folder: Path, marker: str) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "ui.json").write_text(json.dumps({"marker": marker}), encoding="utf-8")
    (folder / "snapshots" / "abc").mkdir(parents=True)
    (folder / "snapshots" / "abc" / "ui.json").write_text("{}", encoding="utf-8")


def test_legacy_migration_is_complete_and_runs_once(tmp_path: Path) -> None:
    legacy = tmp_path / "legacy"
    root = tmp_path / "sosho-root"
    with_graph = tmp_path / "with-graph"
    without_graph = tmp_path / "without-graph"
    for folder in (root, with_graph, without_graph):
        init_repo(folder)
    _graph(legacy, "root")
    _graph(legacy / "repos" / "one", "one")
    (legacy / "repos.json").write_text(
        json.dumps(
            [
                {"id": "default", "name": "sosho", "path": str(root), "data_dir": str(legacy)},
                {"id": "one", "name": "with-graph", "path": str(with_graph)},
                {"id": "two", "name": "without-graph", "path": str(without_graph)},
            ]
        ),
        encoding="utf-8",
    )
    before = (legacy / "repos.json").read_text(encoding="utf-8")
    new = tmp_path / "new"

    first = migrate_legacy_data(new, legacy, root)
    assert len(first) == 2
    repos = {repo.path: repo for repo in list_repos(new)}
    assert set(repos) == {with_graph.resolve(), root.resolve()}
    one = json.loads((repos[with_graph.resolve()].data_dir / "ui.json").read_text("utf-8"))
    assert one == {"marker": "one"}
    assert (repos[with_graph.resolve()].data_dir / "snapshots" / "abc" / "ui.json").is_file()
    top = json.loads((repos[root.resolve()].data_dir / "ui.json").read_text("utf-8"))
    assert top == {"marker": "root"}
    assert (new / MIGRATION_MARKER).is_file()
    assert (legacy / "repos.json").read_text(encoding="utf-8") == before
    assert (legacy / "ui.json").is_file()

    assert migrate_legacy_data(new, legacy, root) == []
    assert len(list_repos(new)) == 2


def test_legacy_root_graph_follows_the_old_list(tmp_path: Path) -> None:
    legacy = tmp_path / "legacy"
    root = tmp_path / "sosho-root"
    init_repo(root)
    _graph(legacy, "root")
    (legacy / "repos.json").write_text("[]", encoding="utf-8")
    removed = tmp_path / "removed"
    assert migrate_legacy_data(removed, legacy, root) == []
    assert list_repos(removed) == []
    assert (removed / MIGRATION_MARKER).is_file()

    (legacy / "repos.json").unlink()
    unlisted = tmp_path / "unlisted"
    assert len(migrate_legacy_data(unlisted, legacy, root)) == 1
    assert [repo.path for repo in list_repos(unlisted)] == [root.resolve()]
