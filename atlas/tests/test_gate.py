from pathlib import Path

from atlas.cli import app
from atlas.ingest.shell import run
from repo_copy import copy_repo
from typer.testing import CliRunner


def test_gate_monotonic_ratchet(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    run(["git", "add", "-A"], repo)
    run(["git", "commit", "-m", "init"], repo)
    data = tmp_path / ".atlas"
    opts = ["--root", str(repo), "--data", str(data)]
    runner = CliRunner()

    res = runner.invoke(app, ["gate", "--baseline", "HEAD", *opts])
    assert res.exit_code == 0, res.output
    assert "| api_drift |" in res.output
    assert "FAIL" not in res.output

    (repo / "frontend" / "extra.ts").write_text(
        'export const gone = () => fetch("/api/nowhere");\n', encoding="utf-8"
    )
    res = runner.invoke(app, ["gate", "--baseline", "HEAD", *opts])
    assert res.exit_code == 1, res.output
    assert "| api_drift | 3 | 4 | +1 | FAIL |" in res.output
