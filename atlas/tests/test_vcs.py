from pathlib import Path

from atlas.cli import app
from atlas.db import connect
from atlas.ingest.shell import run
from repo_copy import copy_repo
from typer.testing import CliRunner


def test_checkpoint_and_rollback_journey(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    data = tmp_path / ".atlas"
    opts = ["--root", str(repo), "--data", str(data)]
    runner = CliRunner()

    head_before = run(["git", "rev-parse", "HEAD"], repo).strip()
    target = repo / "backend" / "api.py"
    original = target.read_text(encoding="utf-8")
    dead_file = repo / "backend" / "settings.py"
    dead_original = dead_file.read_text(encoding="utf-8")

    res = runner.invoke(app, ["checkpoint", "clean", *opts])
    assert res.exit_code == 0, res.output
    assert "checkpoint clean (git):" in res.output
    assert (data / "baseline.json").is_file()
    assert (data / "clean.json").is_file()
    assert (data / "checkpoints.json").is_file()

    target.write_text("# mutated\n", encoding="utf-8")
    dead_file.unlink()
    extra = repo / "backend" / "extra_temp.py"
    extra.write_text("x = 1\n", encoding="utf-8")

    res = runner.invoke(app, ["rollback", "clean", *opts])
    assert res.exit_code == 0, res.output
    assert "restored clean (git):" in res.output
    assert target.read_text(encoding="utf-8") == original
    assert dead_file.read_text(encoding="utf-8") == dead_original
    assert not extra.exists()

    head_after = run(["git", "rev-parse", "HEAD"], repo).strip()
    assert head_after == head_before

    res = runner.invoke(app, ["rollback", "missing", *opts])
    assert res.exit_code == 2
    assert "not found" in res.output

    res = runner.invoke(app, ["sync", "--deep", *opts])
    assert res.exit_code == 0, res.output
    res = runner.invoke(app, ["checkpoint", *opts])
    assert res.exit_code == 0, res.output
    con = connect(data / "world.duckdb")
    try:
        prev_count = con.execute("SELECT count(*) FROM symbols_prev").fetchone()
        assert prev_count is not None
        assert prev_count[0] > 0
    finally:
        con.close()


def test_jj_checkpoint_and_rollback(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    run(["git", "add", "-A"], repo)
    run(["git", "commit", "-m", "init"], repo)
    run(["jj", "git", "init", "--colocate"], repo)
    data = tmp_path / ".atlas"
    opts = ["--root", str(repo), "--data", str(data)]
    runner = CliRunner()

    target = repo / "backend" / "api.py"
    original = target.read_text(encoding="utf-8")
    dead_file = repo / "backend" / "settings.py"
    dead_original = dead_file.read_text(encoding="utf-8")

    res = runner.invoke(app, ["checkpoint", "clean", *opts])
    assert res.exit_code == 0, res.output
    assert "checkpoint clean (jj):" in res.output

    target.write_text("# mutated\n", encoding="utf-8")
    dead_file.unlink()
    extra = repo / "backend" / "extra_jj.py"
    extra.write_text("x = 1\n", encoding="utf-8")

    res = runner.invoke(app, ["rollback", "clean", *opts])
    assert res.exit_code == 0, res.output
    assert "restored clean (jj):" in res.output
    assert target.read_text(encoding="utf-8") == original
    assert dead_file.read_text(encoding="utf-8") == dead_original
    assert not extra.exists()
