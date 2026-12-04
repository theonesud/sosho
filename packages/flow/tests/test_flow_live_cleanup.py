from pathlib import Path

from live_cleanup import doomed_runs_sql, remove_run_folders

GONE = "a" * 32
KEPT = "b" * 32


def test_run_folders_of_the_deleted_runs_go_and_others_stay(tmp_path: Path) -> None:
    for run_id in (GONE, KEPT):
        (tmp_path / "flow" / run_id).mkdir(parents=True)
        (tmp_path / "flow" / run_id / "summary.md").write_text("x")
        (tmp_path / "flow" / "logs" / run_id).mkdir(parents=True)
    (tmp_path / "flow" / "_catalog").mkdir()
    assert remove_run_folders(tmp_path, [GONE, "../escape", "not-a-run-id"]) == 2
    assert not (tmp_path / "flow" / GONE).exists()
    assert not (tmp_path / "flow" / "logs" / GONE).exists()
    assert (tmp_path / "flow" / KEPT / "summary.md").exists()
    assert (tmp_path / "flow" / "logs" / KEPT).exists()
    assert (tmp_path / "flow" / "_catalog").exists()


def test_the_run_query_follows_sub_runs_of_the_test_workflows() -> None:
    sql = doomed_runs_sql(["live_a", "live_b"])
    assert "workflow_id in ('live_a', 'live_b')" in sql
    assert "parent_run_id" in sql
