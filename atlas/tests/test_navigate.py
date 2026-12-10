import shutil
from pathlib import Path

from atlas.cli import app
from typer.testing import CliRunner

FIXTURE = Path(__file__).parent / "fixtures" / "repo"
CYCLE = "backend/core -> backend/jobs -> backend/graph -> backend/core"


def test_navigate_journey(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    shutil.copytree(FIXTURE, repo)
    data = tmp_path / ".atlas"
    runner = CliRunner()
    shallow = tmp_path / "shallow"

    res = runner.invoke(app, ["sync", "--root", str(repo), "--data", str(shallow)])
    assert res.exit_code == 0, res.output
    res = runner.invoke(app, ["map", "--data", str(shallow)])
    assert res.exit_code == 2
    assert "run atlas sync --deep" in res.output
    res = runner.invoke(app, ["blast", "run_state", "--data", str(tmp_path / "none")])
    assert res.exit_code == 2
    assert "run atlas sync --deep" in res.output

    res = runner.invoke(app, ["sync", "--deep", "--root", str(repo), "--data", str(data)])
    assert res.exit_code == 0, res.output

    check_map(runner, data)
    check_blast(runner, data)
    check_slice(runner, data, repo)


def check_map(runner: CliRunner, data: Path) -> None:
    res = runner.invoke(app, ["map", "--data", str(data)])
    assert res.exit_code == 0, res.output
    out = res.output.splitlines()
    assert out[0] == "== Units by fan_in+fan_out (tests excluded) =="
    assert out[1] == "backend/graph edges=10 modules=4 loc=12 inst=0.46"
    assert "frontend edges=0 modules=2 loc=27 inst=-" in out
    assert "== Cycles (2) ==" in out
    assert f"unit_cycle backend/core backend/jobs {CYCLE}" in out
    assert sum(line.startswith("unit_cycle ") for line in out) == 1
    assert "== Backend routes (6) ==" in out
    assert "GET /workflow/runs/{run_id} backend/routes/workflow/runs.py:6" in out
    assert "== Frontend entry points (3, no internal importer) ==" in out
    assert "frontend/packages/workflow/title.ts loc=1" in out
    assert "== Dead symbols (8) ==" in out
    assert "backend/core 1" in out

    res = runner.invoke(app, ["map", "backend/graph", "--data", str(data)])
    assert "== Backend routes (0) ==" in res.output.splitlines()
    assert "== Cycles (1) ==" in res.output.splitlines()


def check_blast(runner: CliRunner, data: Path) -> None:
    res = runner.invoke(app, ["blast", "run_state", "--depth", "5", "--data", str(data)])
    assert res.exit_code == 0, res.output
    assert res.output.splitlines() == [
        "blast run_state depth=5 start=1 symbols",
        "== Backend (by depth) ==",
        "d0 run_state function backend/routes/workflow/runs.py:16",
        "  d1 get_run function backend/routes/workflow/runs.py:7"
        " [route GET /workflow/runs/{run_id}]",
        "== HTTP routes ==",
        "GET /workflow/runs/{param} backend/routes/workflow/runs.py:6",
        "  <- GET call frontend/graph/run.ts:2 in loadRun",
        "== Frontend (by depth) ==",
        "d2 loadRun variable frontend/graph/run.ts:1",
        "  d3 showRun variable frontend/graph/run.ts:4",
        "    d4 two variable frontend/graph/two.ts:4",
        "      d5 one variable frontend/graph/one.ts:4",
        "== Top-level frontend symbols ==",
        "summary: backend=2 routes=1 frontend=4 top_level=0",
    ]

    res = runner.invoke(
        app,
        ["blast", "backend/routes/workflow/items.py:get_item", "--depth", "4", "--data", str(data)],
    )
    assert res.exit_code == 0, res.output
    out = res.output.splitlines()
    assert "  <- ANY call frontend/graph/run.ts:10 in path" in out
    assert "d1 path property frontend/graph/run.ts:10" in out
    assert "  d2 getItem property frontend/graph/run.ts:15" in out
    assert "    d3 loadItem variable frontend/graph/run.ts:18" in out
    assert "      d4 showRun variable frontend/graph/run.ts:4" in out

    res = runner.invoke(app, ["blast", "backend/core/util.py:used_helper", "--data", str(data)])
    assert "  d1 unused_helper function backend/core/util.py:10" in res.output.splitlines()

    res = runner.invoke(app, ["blast", "VALUE", "--data", str(data)])
    assert res.exit_code == 2
    assert "VALUE is ambiguous, 7 matches. Use path:Name." in res.output
    assert "VALUE variable backend/core/util.py:3" in res.output

    res = runner.invoke(app, ["blast", "nothing_here", "--data", str(data)])
    assert res.exit_code == 2
    assert "nothing_here matches no file or symbol" in res.output


def check_slice(runner: CliRunner, data: Path, repo: Path) -> None:
    opts = ["--root", str(repo), "--data", str(data)]
    res = runner.invoke(app, ["slice", *opts])
    assert res.output.splitlines() == [
        "== Domains (1) ==",
        "workflow roots=2 files=4 loc=45 routes=5",
    ]

    res = runner.invoke(app, ["slice", "workflow", *opts])
    assert res.exit_code == 0, res.output
    out = res.output.splitlines()
    assert "backend/routes/workflow files=3 loc=44" in out
    assert "frontend/packages/workflow files=1 loc=1" in out
    assert "== Backend routes (5) ==" in out
    assert "== Env vars read (0) ==" in out
    assert "backend -> backend/routes/workflow 1" in out
    assert "api_drift: 1 (orphan_endpoint 1)" in out
    assert "dead_symbols: 0" in out
    assert out[-1] == "diagnostics: 0"

    res = runner.invoke(app, ["slice", "nope", *opts])
    assert res.exit_code == 2
    assert "unknown domain nope. Known: workflow" in res.output
