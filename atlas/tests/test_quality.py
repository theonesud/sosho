from pathlib import Path

from atlas.cli import app
from atlas.config import load_config
from atlas.db import connect
from atlas.ingest.functions import file_rows
from repo_copy import copy_repo
from typer.testing import CliRunner

DUP_A = "backend/quality/dup_a.py"
DUP_B = "backend/quality/dup_b.py"


def test_quality_journey(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    data = tmp_path / ".atlas"
    opts = ["--root", str(repo), "--data", str(data)]
    runner = CliRunner()

    res = runner.invoke(app, ["sync", *opts])
    assert res.exit_code == 0, res.output
    assert "duplicates: 1" in res.output.splitlines()
    assert "functions: 35" in res.output.splitlines()
    con = connect(data / "world.duckdb")
    try:
        assert con.execute("SELECT * FROM duplicates ORDER BY file").fetchall() == [
            (1, "py", DUP_A, 5, 19, 105, False),
            (1, "py", DUP_B, 4, 18, 105, False),
        ]
        assert con.execute("SELECT * FROM v_duplicates").fetchall() == [
            (1, "py", 105, 15, DUP_A, 5, 19, DUP_B, 4, 18, False)
        ]
        assert con.execute(
            "SELECT name, line, end_line, loc, params, branches, max_depth FROM functions"
            " WHERE file = ? ORDER BY line",
            [DUP_A],
        ).fetchall() == [
            ("helper", 1, 2, 2, 1, 1, 0),
            ("tally", 5, 16, 12, 1, 3, 2),
            ("classify", 19, 33, 15, 5, 12, 5),
        ]
        assert con.execute(
            "SELECT issue, name, value FROM v_complexity ORDER BY issue"
        ).fetchall() == [
            ("complex_function", "classify", 12),
            ("deep_nesting", "classify", 5),
        ]
        assert con.execute("SELECT count(*) FROM v_untested").fetchone() == (0,)
    finally:
        con.close()

    existing_toml = (repo / "atlas.toml").read_text(encoding="utf-8")
    (repo / "atlas.toml").write_text(
        f"{existing_toml}\nlong_function_loc = 12\nlarge_file_loc = 30\nmany_params_count = 4\n",
        encoding="utf-8",
    )
    res = runner.invoke(app, ["sync", "--deep", *opts])
    assert res.exit_code == 0, res.output
    con = connect(data / "world.duckdb")
    try:
        assert con.execute(
            "SELECT issue, file, name, value FROM v_complexity"
            " WHERE issue IN ('long_function', 'large_file', 'many_params') ORDER BY issue, file"
        ).fetchall() == [
            ("large_file", DUP_A, DUP_A, 33),
            ("long_function", DUP_A, "classify", 15),
            ("many_params", DUP_A, "classify", 5),
        ]
        assert con.execute(
            "SELECT name, file, line FROM v_untested WHERE file LIKE 'backend/quality/%'"
            " ORDER BY file, line"
        ).fetchall() == [
            ("tally", DUP_A, 5),
            ("classify", DUP_A, 19),
            ("tally_copy", DUP_B, 4),
            ("combine", DUP_B, 18),
        ]
        assert con.execute("SELECT lang, kind, name, file, line FROM v_test_only").fetchall() == [
            ("py", "function", "helper", DUP_A, 1)
        ]
    finally:
        con.close()

    res = runner.invoke(app, ["audit", *opts])
    out = res.output.splitlines()
    assert "== Duplicates ==" in out
    assert "duplicates: 1" in out
    assert f"105 15 {DUP_A}:5 {DUP_B}:4" in out
    assert "complexity.complex_function: 1" in out
    assert f"complex_function classify {DUP_A}:19 12" in out
    assert "untested.py: 9" in out
    assert "untested.ts: 2" in out
    assert "test_only: 1" in out
    assert f"py function helper {DUP_A}:1" in out

    res = runner.invoke(app, ["map", "--data", str(data)])
    out = res.output.splitlines()
    assert "== Duplicates (1) ==" in out
    assert f"105 tokens {DUP_A}:5 {DUP_B}:4" in out
    assert f"deep_nesting classify {DUP_A}:19 5" in out
    assert "backend/quality 4" in out

    res = runner.invoke(app, ["slice", "workflow", *opts])
    assert "duplicates: 0" in res.output.splitlines()


def test_branch_counts(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    config = load_config(repo)
    py_rows = file_rows(
        "backend/comp.py",
        b"def f(xs):\n    return [x for x in xs if x > 0]\n",
        "py",
        config,
    )
    assert py_rows[0][7] == 2
    ts_rows = file_rows(
        "frontend/nullish.ts",
        b"export const g = (a?: string, b?: string) => a ?? b ?? 'x';\n",
        "ts",
        config,
    )
    assert ts_rows[0][7] == 3
