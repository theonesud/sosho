import shutil
from pathlib import Path

from atlas.cli import app
from typer.testing import CliRunner

FIXTURE = Path(__file__).parent / "fixtures" / "repo"


def test_cli_journey(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    shutil.copytree(FIXTURE, repo)
    (repo / "backend" / "unused.py").write_text("import json\n", encoding="utf-8")
    data = tmp_path / ".atlas"
    opts = ["--root", str(repo), "--data", str(data)]
    runner = CliRunner()

    res = runner.invoke(app, ["query", "SELECT 1", "--data", str(data)])
    assert res.exit_code == 2
    assert "run atlas sync first" in res.output

    res = runner.invoke(app, ["sync", *opts])
    assert res.exit_code == 0, res.output
    lines = res.output.splitlines()
    assert lines[:6] == [
        "api_edges: 13",
        "env_vars: 23",
        "infra_wiring: 6",
        "diagnostics: 1",
        "modules: 20",
        "module_edges: 25",
    ]
    assert lines[6].startswith("skipped linters: ")

    res = runner.invoke(app, ["audit", "--save", "baseline", *opts])
    assert res.exit_code == 0, res.output
    out = res.output.splitlines()
    assert "== API drift ==" in out
    assert "api_drift.broken_call: 2" in out
    assert "api_drift.orphan_endpoint: 1" in out
    assert "env_drift.dead_in_infra: 3" in out
    assert "env_drift.missing_in_infra: 4" in out
    assert "env_drift.public_secret: 2" in out
    assert "diagnostics.ruff.F: 1" in out
    assert (
        "orphan_endpoint POST /workflow/runs/{param}/cancel backend/routes/workflow/runs.py:11"
        in out
    )
    assert (data / "baseline.json").is_file()

    res = runner.invoke(app, ["audit", "--limit", "1", *opts])
    assert "... 2 more" in res.output

    res = runner.invoke(app, ["compare", *opts])
    assert res.exit_code == 0, res.output
    assert res.output.splitlines() == [
        "api_drift: 3 -> 3",
        "env_drift: 9 -> 9",
        "diagnostics: 1 -> 1",
    ]

    extra = repo / "frontend" / "extra.ts"
    extra.write_text('export const gone = () => fetch("/api/nowhere");\n', encoding="utf-8")
    res = runner.invoke(app, ["compare", *opts])
    assert res.exit_code == 1
    assert "api_drift.broken_call: 2 -> 3" in res.output
    assert "api_drift: 3 -> 4" in res.output

    res = runner.invoke(app, ["compare", "--baseline", "nope", *opts])
    assert res.exit_code == 2
    assert "not found" in res.output

    res = runner.invoke(app, ["query", "SELECT count(*) AS n FROM api_edges", "--data", str(data)])
    assert res.exit_code == 0
    assert res.output.splitlines() == ["n", "14"]

    res = runner.invoke(
        app, ["query", "INSERT INTO env_vars VALUES ('A','b','c',1)", "--data", str(data)]
    )
    assert res.exit_code == 2
    assert "error:" in res.output
