import shutil
from pathlib import Path

from atlas.cli import app
from atlas.db import connect
from typer.testing import CliRunner

FIXTURE = Path(__file__).parent / "fixtures" / "repo"
DOC_DRIFT = [
    ("README.md", 3, "make", "nope"),
    ("README.md", 4, "path", "backend/api.py:99"),
    ("README.md", 4, "path", "backend/gone.py"),
    ("README.md", 5, "path", "docs/gone.md"),
    ("README.md", 6, "route", "POST /api/nothing"),
    ("README.md", 7, "env", "APP_NOPE"),
]
CONFIG_DRIFT = [
    ("Dockerfile", 8, "docker_copy", "missing.txt"),
    ("Makefile", 3, "script_path", "bin/gone.py"),
    ("Makefile", 4, "compose_port", "9999"),
    ("compose.yaml", 18, "compose_service", "cache"),
    ("compose.yaml", 19, "entry_module", "backend.missing"),
]


def test_drift_journey(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    shutil.copytree(FIXTURE, repo)
    data = tmp_path / ".atlas"
    opts = ["--root", str(repo), "--data", str(data)]
    runner = CliRunner()

    res = runner.invoke(app, ["sync", *opts])
    assert res.exit_code == 0, res.output
    assert "doc_refs: 11" in res.output.splitlines()
    assert "config_refs: 13" in res.output.splitlines()
    con = connect(data / "world.duckdb")
    try:
        assert con.execute("SELECT * FROM v_doc_drift ORDER BY 1, 2, 3, 4").fetchall() == (
            DOC_DRIFT
        )
        assert con.execute("SELECT * FROM v_config_drift ORDER BY 1, 2, 3, 4").fetchall() == (
            CONFIG_DRIFT
        )
        assert con.execute("SELECT count(*) FROM doc_refs WHERE ok").fetchone() == (5,)
        assert con.execute("SELECT kind, ok FROM config_refs WHERE line = 9").fetchall() == [
            ("healthcheck_route", True),
            ("entry_module", True),
        ]
    finally:
        con.close()

    res = runner.invoke(app, ["audit", *opts])
    out = res.output.splitlines()
    assert "== Docs drift ==" in out
    assert "symbol checks need atlas sync --deep" in out
    assert "doc_drift.path: 3" in out
    assert "config_drift.compose_service: 1" in out
    assert "path backend/gone.py README.md:4" in out
    assert "compose_port 9999 Makefile:4" in out

    dockerfile = repo / "Dockerfile"
    dockerfile.write_text(
        dockerfile.read_text(encoding="utf-8").replace("api:app", "api:nope"), encoding="utf-8"
    )
    res = runner.invoke(app, ["sync", "--deep", *opts])
    assert res.exit_code == 0, res.output
    assert "doc_refs: 13" in res.output.splitlines()
    con = connect(data / "world.duckdb")
    try:
        assert con.execute("SELECT * FROM v_doc_drift WHERE kind = 'symbol'").fetchall() == [
            ("README.md", 8, "symbol", "vanished_helper()")
        ]
        assert con.execute(
            "SELECT target FROM v_config_drift WHERE kind = 'entry_module'"
            " AND source = 'Dockerfile'"
        ).fetchall() == [("backend.api:nope",)]
    finally:
        con.close()

    res = runner.invoke(app, ["audit", *opts])
    assert "symbol checks need atlas sync --deep" not in res.output.splitlines()
    assert "doc_drift.symbol: 1" in res.output.splitlines()

    res = runner.invoke(app, ["map", "--data", str(data)])
    out = res.output.splitlines()
    assert "== Docs drift (7) ==" in out
    assert "== Config drift (6) ==" in out
    assert "symbol vanished_helper() README.md:8" in out

    res = runner.invoke(app, ["slice", "workflow", *opts])
    assert "doc_drift: 0" in res.output.splitlines()
    assert "config_drift: 0" in res.output.splitlines()
