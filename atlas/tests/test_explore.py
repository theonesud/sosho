import json
from pathlib import Path

from atlas.cli import app
from atlas.ingest.shell import run
from repo_copy import copy_repo
from typer.testing import CliRunner


def test_explore_init_compare_and_promote(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    run(["git", "add", "-A"], repo)
    run(["git", "commit", "-m", "init"], repo)
    data = tmp_path / ".atlas"
    opts = ["--root", str(repo), "--data", str(data)]
    runner = CliRunner()

    res = runner.invoke(app, ["explore", "init", "plan-a", "plan-b", *opts])
    assert res.exit_code == 0, res.output
    store_data = json.loads((data / "explore.json").read_text(encoding="utf-8"))
    assert store_data["backend"] == "git"
    ws_a = repo.parent / f"{repo.name}-plan-a"
    ws_b = repo.parent / f"{repo.name}-plan-b"
    assert ws_a.is_dir()
    assert ws_b.is_dir()

    (ws_a / "frontend" / "clean.ts").write_text("export const ok = 1;\n", encoding="utf-8")
    (ws_b / "frontend" / "broken.ts").write_text(
        'export const bad = () => fetch("/api/broken-explore");\n', encoding="utf-8"
    )

    res = runner.invoke(app, ["explore", "compare", *opts])
    assert res.exit_code == 0, res.output
    lines = res.output.splitlines()
    assert lines[0].startswith("plan-a PASS")
    assert any(line.startswith("plan-b FAIL (api_drift)") for line in lines)

    res = runner.invoke(app, ["explore", "promote", "plan-a", *opts])
    assert res.exit_code == 0, res.output
    assert "promoted: plan-a" in res.output
    assert (repo / "frontend" / "clean.ts").is_file()
    assert not ws_a.exists()
    assert not ws_b.exists()


def test_jj_explore_init_compare_and_promote(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    run(["git", "add", "-A"], repo)
    run(["git", "commit", "-m", "init"], repo)
    run(["jj", "git", "init", "--colocate"], repo)
    data = tmp_path / ".atlas"
    opts = ["--root", str(repo), "--data", str(data)]
    runner = CliRunner()

    res = runner.invoke(app, ["explore", "init", "plan-a", "plan-b", *opts])
    assert res.exit_code == 0, res.output
    store_data = json.loads((data / "explore.json").read_text(encoding="utf-8"))
    assert store_data["backend"] == "jj"
    ws_a = repo.parent / f"{repo.name}-plan-a"
    ws_b = repo.parent / f"{repo.name}-plan-b"
    assert ws_a.is_dir()
    assert ws_b.is_dir()

    (ws_a / "frontend" / "clean.ts").write_text("export const ok = 1;\n", encoding="utf-8")
    (ws_b / "frontend" / "broken.ts").write_text(
        'export const bad = () => fetch("/api/broken-explore");\n', encoding="utf-8"
    )

    res = runner.invoke(app, ["explore", "compare", *opts])
    assert res.exit_code == 0, res.output
    lines = res.output.splitlines()
    assert lines[0].startswith("plan-a PASS")
    assert any(line.startswith("plan-b FAIL (api_drift)") for line in lines)

    res = runner.invoke(app, ["explore", "promote", "plan-a", *opts])
    assert res.exit_code == 0, res.output
    assert "promoted: plan-a" in res.output
    assert (repo / "frontend" / "clean.ts").is_file()
    assert not ws_a.exists()
    assert not ws_b.exists()
