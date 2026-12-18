import json
from pathlib import Path

from atlas.cli import app
from atlas.db import connect
from atlas.ingest.scip_symbol import describe
from atlas.ingest.shell import run_result
from repo_copy import copy_repo
from typer.testing import CliRunner

UTIL = "scip-python python backend . `backend.core.util`/"


def test_symbols_journey(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    data = tmp_path / ".atlas"
    opts = ["--root", str(repo), "--data", str(data)]
    runner = CliRunner()

    res = runner.invoke(app, ["sync", *opts])
    assert res.exit_code == 0, res.output
    assert "symbols:" not in res.output

    res = runner.invoke(app, ["sync", "--deep", *opts])
    assert res.exit_code == 0, res.output
    lines = res.output.splitlines()
    assert any(line.startswith("symbols: ") for line in lines)
    assert any(line.startswith("symbol_refs: ") for line in lines)
    assert any(line.startswith("scip: ") and line.endswith("s") for line in lines)

    con = connect(data / "world.duckdb")
    try:
        assert con.execute(
            "SELECT lang, kind, name, file, line FROM v_dead_symbols ORDER BY lang, file, line"
        ).fetchall() == [
            ("py", "function", "unused_helper", "backend/core/util.py", 10),
            ("py", "function", "combine", "backend/quality/dup_b.py", 18),
            ("py", "class", "Settings", "backend/settings.py", 7),
            ("py", "variable", "SECRET", "backend/settings.py", 15),
            ("py", "variable", "MODE", "backend/settings.py", 16),
            ("py", "variable", "REGION", "backend/settings.py", 17),
            ("py", "class", "Credentials", "backend/settings.py", 20),
            ("ts", "variable", "unusedExport", "frontend/graph/three.ts", 7),
        ]
        assert con.execute(
            "SELECT s.name, x.reason FROM symbol_exclusions x JOIN symbols s USING (symbol)"
            " WHERE s.name IN ('clean_token', 'check', 'create_item') ORDER BY s.name"
        ).fetchall() == [
            ("check", "route_handler"),
            ("clean_token", "decorated_entrypoint"),
            ("create_item", "route_handler"),
        ]
        assert con.execute(
            "SELECT file, line, role, caller FROM symbol_refs WHERE symbol = ? AND role = 'ref'",
            [f"{UTIL}used_helper()."],
        ).fetchall() == [("backend/core/util.py", 11, "ref", f"{UTIL}unused_helper().")]
        local_count = con.execute(
            "SELECT count(*) FROM symbols WHERE kind = 'local_variable'"
        ).fetchone()
        assert local_count is not None
        assert local_count[0] > 0
    finally:
        con.close()

    res = runner.invoke(app, ["audit", *opts])
    out = res.output.splitlines()
    assert "dead_symbols: 8" in out
    assert "dead_symbols.py: 7" in out
    assert "dead_symbols.ts: 1" in out
    assert "py function unused_helper backend/core/util.py:10" in out

    (repo / "backend" / "unrelated.py").write_text(
        "class BaseA:\n"
        "    def shared_name(self) -> None: ...\n"
        "class BaseB:\n"
        "    pass\n"
        "class ChildB(BaseB):\n"
        "    def shared_name(self) -> None: ...\n",
        encoding="utf-8",
    )
    res = runner.invoke(app, ["sync", "--deep", *opts])
    assert res.exit_code == 0, res.output
    con = connect(data / "world.duckdb")
    try:
        excluded = con.execute(
            "SELECT s.file, s.name, x.reason FROM symbol_exclusions x"
            " JOIN symbols s USING (symbol)"
            " WHERE s.file = 'backend/unrelated.py' AND s.name = 'shared_name'"
        ).fetchall()
        assert excluded == []
    finally:
        con.close()


def test_symbols_auto_detect_root_python_project(tmp_path: Path) -> None:
    repo = tmp_path / "ext_repo"
    (repo / "src" / "pkg").mkdir(parents=True)
    (repo / "pyproject.toml").write_text('[project]\nname = "ext"\n', encoding="utf-8")
    (repo / "src" / "pkg" / "__init__.py").write_text("", encoding="utf-8")
    (repo / "src" / "pkg" / "app.py").write_text(
        "def used_fn() -> int:\n    return 1\n\ndef unused_fn() -> int:\n    return used_fn()\n",
        encoding="utf-8",
    )
    run_result(["git", "init"], repo)
    run_result(["git", "config", "user.email", "t@example.com"], repo)
    run_result(["git", "config", "user.name", "Test"], repo)
    run_result(["git", "add", "."], repo)
    run_result(["git", "commit", "-m", "init"], repo)
    sha = run_result(["git", "rev-parse", "HEAD"], repo).stdout.strip()

    data = tmp_path / ".atlas"
    res = CliRunner().invoke(app, ["sync", "--deep", "--root", str(repo), "--data", str(data)])
    assert res.exit_code == 0, res.output
    ui_payload = json.loads((data / "ui.json").read_text(encoding="utf-8"))
    assert len(ui_payload["symbols"]) > 0
    assert (data / "snapshots" / sha / "ui.json").is_file()


def test_describe_backtick_param_with_parens() -> None:
    symbol = (
        "scip-typescript npm pkg 1.0 "
        "src/A.tsx/UsageBar().(`{ a, /* (note ``x``) */ b = 1 }`)typeLiteral10:a."
    )
    assert describe(symbol, 0) == ("attribute", "a")
