from pathlib import Path

from backend.packages.atlas.tests.host_support import git, host_client, init_repo


def test_commit_history_pages_search_and_head_journey(tmp_path: Path) -> None:
    repo_dir = tmp_path / "project"
    init_repo(repo_dir)
    for number in range(2, 121):
        (repo_dir / "app.py").write_text(f"x = {number}\n", encoding="utf-8")
        git(repo_dir, "commit", "-q", "-am", f"change number {number}")
    head_sha = git(repo_dir, "rev-parse", "HEAD")
    oldest_sha = git(repo_dir, "rev-list", "--max-parents=0", "HEAD")

    with host_client(tmp_path / "data") as client:
        added = client.post("/atlas/repos", json={"path": str(repo_dir), "scan": False})
        repo_id = added.json()["id"]
        url = f"/atlas/snapshots?repo={repo_id}"

        first = client.get(url).json()
        assert len(first["commits"]) == 50
        assert first["has_more"] is True
        assert first["commits"][0]["id"] == head_sha
        assert [c["id"] for c in first["commits"] if c["is_head"]] == [head_sha]

        second = client.get(url + "&offset=50").json()
        assert len(second["commits"]) == 50
        assert second["has_more"] is True
        assert second["commits"][0]["subject"] == "change number 70"
        assert not any(c["is_head"] for c in second["commits"])

        last = client.get(url + "&offset=100&limit=200").json()
        assert len(last["commits"]) == 20
        assert last["has_more"] is False
        assert last["commits"][-1]["id"] == oldest_sha

        by_text = client.get(url + "&q=NUMBER 11").json()
        assert [c["subject"] for c in by_text["commits"]][:2] == [
            "change number 119",
            "change number 118",
        ]
        assert len(by_text["commits"]) == 11
        assert by_text["has_more"] is False

        paged = client.get(url + "&q=change&limit=10&offset=10").json()
        assert len(paged["commits"]) == 10
        assert paged["has_more"] is True
        assert paged["commits"][0]["subject"] == "change number 110"

        by_sha = client.get(url + f"&q={oldest_sha[:8]}").json()
        assert [c["id"] for c in by_sha["commits"]] == [oldest_sha]
        assert by_sha["commits"][0]["is_head"] is False

        assert client.get(url + "&q=no-such-commit").json() == {"commits": [], "has_more": False}
        assert client.get(url + "&limit=201").status_code == 422
        assert client.get(url + "&offset=-1").status_code == 422

        assert client.delete(f"/atlas/repos/{repo_id}").status_code == 200
