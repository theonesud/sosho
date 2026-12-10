import shutil
from pathlib import Path

from atlas.cli import app
from atlas.db import connect
from atlas.ingest.files import unit_of
from typer.testing import CliRunner

FIXTURE = Path(__file__).parent / "fixtures" / "repo"
PY_CYCLE = "backend/graph/a.py -> backend/graph/b.py -> backend/graph/c.py -> backend/graph/a.py"
TS_CYCLE = " -> ".join(f"frontend/graph/{n}.ts" for n in ("one", "two", "three", "one"))
UNIT_CYCLE = "backend/core -> backend/jobs -> backend/graph -> backend/core"


def test_graph_journey(tmp_path: Path) -> None:
    assert unit_of("backend/packages/workflow/tests/run/test_a.py", 3) == (
        "backend/packages/workflow/tests"
    )
    assert unit_of("frontend/packages/workflow/run/stream.test.ts", 3) == (
        "frontend/packages/workflow:tests"
    )
    assert unit_of("backend/app.py", 3) == "backend"
    repo = tmp_path / "repo"
    shutil.copytree(FIXTURE, repo)
    data = tmp_path / ".atlas"
    res = CliRunner().invoke(app, ["sync", "--root", str(repo), "--data", str(data)])
    assert res.exit_code == 0, res.output
    assert "modules: 21" in res.output.splitlines()

    con = connect(data / "world.duckdb")
    try:
        assert con.execute("SELECT * FROM v_cycles ORDER BY cycle").fetchall() == [
            (PY_CYCLE, 3),
            (TS_CYCLE, 3),
        ]
        assert con.execute(
            "SELECT src, dst, external FROM module_edges"
            " WHERE src LIKE '%/c.py' OR dst = 'zod' ORDER BY src"
        ).fetchall() == [
            ("backend/graph/c.py", "backend/graph/a.py", False),
            ("frontend/graph/one.ts", "zod", True),
        ]
        assert con.execute(
            "SELECT * FROM v_arch_violations ORDER BY rule, src, dst"
        ).fetchall() == [
            (
                "against_flow",
                "backend/core/util.py",
                "backend/graph/d.py",
                1,
                "backend/core->backend/graph 1 vs backend/graph->backend/core 2",
            ),
            ("unit_cycle", "backend/core", "backend/jobs", 0, UNIT_CYCLE),
            ("unit_cycle", "backend/graph", "backend/core", 0, UNIT_CYCLE),
            ("unit_cycle", "backend/jobs", "backend/graph", 0, UNIT_CYCLE),
        ]
        assert con.execute(
            "SELECT path, unit, fan_in, fan_out, instability, loc, god FROM v_module_metrics"
            " WHERE path IN ('backend/graph/d.py', 'backend/graph/a.py', 'backend/api.py')"
            " ORDER BY path"
        ).fetchall() == [
            ("backend/api.py", "backend", 0, 2, 1.0, 7, False),
            ("backend/graph/a.py", "backend/graph", 1, 2, 2 / 3, 4, False),
            ("backend/graph/d.py", "backend/graph", 2, 0, 0.0, 1, False),
        ]
    finally:
        con.close()

    res = CliRunner().invoke(app, ["audit", "--root", str(repo), "--data", str(data)])
    out = res.output.splitlines()
    assert "cycles: 2" in out
    assert "arch_violations.unit_cycle: 3" in out
    assert "god_modules: 0" in out
