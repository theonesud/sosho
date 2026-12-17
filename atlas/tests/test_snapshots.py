import json
from pathlib import Path

import pytest
from atlas.ingest.shell import run_result

from atlas import snapshots


def _git(repo: Path, *args: str) -> str:
    res = run_result(["git", *args], repo)
    assert res.returncode == 0, res.stderr
    return res.stdout.strip()


def _write_ui(data: Path, modules: int, issues: int) -> None:
    data.mkdir(parents=True, exist_ok=True)
    payload = {
        "meta": {
            "generated_at": "2026-12-17T00:00:00+00:00",
            "deep": True,
            "repo_name": "demo",
            "counts": {"modules": modules, "api_drift": issues},
        }
    }
    (data / "ui.json").write_text(json.dumps(payload), encoding="utf-8")


def test_snapshot_lifecycle_with_real_git(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    data = repo / ".atlas"
    repo.mkdir()
    _git(repo, "init")
    _git(repo, "config", "user.name", "Test User")
    _git(repo, "config", "user.email", "test@example.com")
    (repo / "app.py").write_text("x = 1\n", encoding="utf-8")
    _git(repo, "add", "app.py")
    _git(repo, "commit", "-m", "initial commit")

    git_info = snapshots.collect_git_info(repo)
    assert git_info is not None
    assert git_info.subject == "initial commit"
    assert git_info.dirty is False

    _write_ui(data, modules=10, issues=5)
    first = snapshots.save_snapshot(repo, data, label="before")
    assert first.label == "before"
    assert first.git is not None
    assert first.git.sha == git_info.sha
    assert snapshots.load_snapshot_ui(data, first.id).is_file()

    (repo / "app.py").write_text("x = 2\n", encoding="utf-8")
    _git(repo, "add", "app.py")
    _git(repo, "commit", "-m", "second commit")
    _write_ui(data, modules=12, issues=2)
    second = snapshots.save_snapshot(repo, data, label="after")

    listed = snapshots.list_snapshots(data)
    assert [item.id for item in listed] == [second.id, first.id]

    deltas = snapshots.diff_snapshots(data, first.id, second.id)
    by_key = {row.key: row for row in deltas}
    assert by_key["modules"].delta == 2
    assert by_key["api_drift"].delta == -3

    with pytest.raises(snapshots.SnapshotError):
        snapshots.load_snapshot_ui(data, "../bad")

    snapshots.delete_snapshot(data, first.id)
    assert [item.id for item in snapshots.list_snapshots(data)] == [second.id]

    commits = snapshots.list_git_commits(repo, data, limit=10)
    assert len(commits) == 2
    assert commits[0].is_head is True
    assert commits[0].subject == "second commit"
    assert commits[1].is_head is False
    assert commits[1].subject == "initial commit"
    assert commits[0].cached is False
