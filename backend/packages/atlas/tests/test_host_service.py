import json
from pathlib import Path

from backend.packages.atlas.tests.host_support import (
    TOKEN,
    host_client,
    init_repo,
)


def test_registry_and_snapshot_journey(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    repo_dir = tmp_path / "project"
    sha = init_repo(repo_dir)

    with host_client(data_dir) as client:
        assert client.get("/atlas/repos").json() == {"repos": []}
        no_repo = client.get("/atlas/snapshot")
        assert no_repo.status_code == 404
        assert no_repo.json()["error"]["code"] == "atlas_repo_not_found"

        bad = client.post("/atlas/repos", json={"path": str(tmp_path / "missing")})
        assert bad.status_code == 400
        assert bad.json()["error"]["code"] == "atlas_invalid_repo"

        added = client.post("/atlas/repos", json={"path": str(repo_dir), "scan": False})
        assert added.status_code == 200
        repo_id = added.json()["id"]
        assert added.json()["is_default"] is False
        assert added.json()["path"] == str(repo_dir.resolve())

        listed = client.get("/atlas/repos").json()["repos"]
        assert [item["id"] for item in listed] == [repo_id]
        assert listed[0]["has_snapshot"] is False

        missing = client.get("/atlas/snapshot")
        assert missing.json()["error"]["code"] == "atlas_snapshot_missing"

        graph_dir = data_dir / "repos" / repo_id
        graph_dir.mkdir(parents=True)
        sample: dict[str, object] = {"meta": {"generated_at": "2026-01-01T00:00:00Z"}}
        (graph_dir / "ui.json").write_text(json.dumps(sample), encoding="utf-8")
        found = client.get(f"/atlas/snapshot?repo={repo_id}")
        assert found.json() == sample
        etag = found.headers["etag"]
        cached = client.get("/atlas/snapshot", headers={"If-None-Match": etag})
        assert cached.status_code == 304

        snap_dir = graph_dir / "snapshots" / sha
        snap_dir.mkdir(parents=True)
        (snap_dir / "ui.json").write_text(json.dumps(sample), encoding="utf-8")
        commits = client.get("/atlas/snapshots").json()["commits"]
        assert commits[0]["id"] == sha
        assert commits[0]["cached"] is True
        assert client.get(f"/atlas/snapshots/{sha}").json() == sample
        assert client.get("/atlas/snapshots/bad:id").status_code == 400

        assert client.delete(f"/atlas/repos/{repo_id}").json() == {"removed": repo_id}
        assert client.get("/atlas/repos").json() == {"repos": []}
        assert client.delete(f"/atlas/repos/{repo_id}").status_code == 404


def test_service_token_is_required(tmp_path: Path) -> None:
    with host_client(tmp_path / "data") as client:
        assert client.get("/atlas/repos", headers={"X-Sosho-Atlas-Token": ""}).status_code == 401
        wrong = client.get("/atlas/repos", headers={"X-Sosho-Atlas-Token": TOKEN + "x"})
        assert wrong.status_code == 401
        assert client.get("/atlas/repos").status_code == 200


def test_browse_journey(tmp_path: Path) -> None:
    (tmp_path / "Beta").mkdir()
    (tmp_path / "alpha").mkdir()
    (tmp_path / ".hidden").mkdir()
    (tmp_path / "file.txt").write_text("x", encoding="utf-8")
    init_repo(tmp_path / "gamma")

    with host_client(tmp_path / "data") as client:
        listing = client.get("/atlas/browse", params={"path": str(tmp_path)}).json()
        assert listing["path"] == str(tmp_path.resolve())
        assert listing["parent"] == str(tmp_path.resolve().parent)
        assert [(e["name"], e["is_repo"]) for e in listing["entries"]] == [
            ("alpha", False),
            ("Beta", False),
            ("gamma", True),
        ]
        assert all(not e["name"].startswith(".") for e in listing["entries"])

        top = client.get("/atlas/browse").json()
        assert top["path"] == "/"
        assert top["parent"] is None

        relative = client.get("/atlas/browse", params={"path": "relative/dir"})
        assert relative.status_code == 400
        assert relative.json()["error"]["code"] == "atlas_invalid_path"
        missing = client.get("/atlas/browse", params={"path": str(tmp_path / "nope")})
        assert missing.status_code == 400
