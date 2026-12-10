from pathlib import Path

from atlas.cli import app
from repo_copy import copy_repo
from typer.testing import CliRunner


def scip_lines(output: str) -> list[str]:
    return [line for line in output.splitlines() if line.startswith("scip ")]


def test_deep_cache_journey(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    data = tmp_path / ".atlas"
    opts = ["--root", str(repo), "--data", str(data)]
    runner = CliRunner()

    res = runner.invoke(app, ["sync", *opts])
    assert res.exit_code == 0, res.output
    res = runner.invoke(app, ["audit", "--save", "fast", *opts])
    assert res.exit_code == 0, res.output

    res = runner.invoke(app, ["sync", "--deep", *opts])
    assert res.exit_code == 0, res.output
    first = scip_lines(res.output)
    assert [line.split(":")[0] for line in first] == ["scip backend", "scip frontend"]
    assert all("indexed" in line for line in first)

    res = runner.invoke(app, ["sync", "--deep", *opts])
    assert scip_lines(res.output) == ["scip backend: reused", "scip frontend: reused"]

    res = runner.invoke(app, ["compare", "--baseline", "fast", "--deep", *opts])
    assert res.exit_code == 0, res.output
    out = res.output.splitlines()
    assert any(line.startswith("skipped deep-only keys: dead_symbols") for line in out)
    assert not any(line.startswith(("dead_symbols", "untested", "test_only")) for line in out)

    res = runner.invoke(app, ["audit", "--save", "baseline", *opts])
    assert res.exit_code == 0, res.output
    res = runner.invoke(app, ["compare", "--deep", *opts])
    assert res.exit_code == 0, res.output
    assert scip_lines(res.output) == []

    util = repo / "backend" / "core" / "util.py"
    util.write_text(
        util.read_text(encoding="utf-8") + "\n\ndef orphan_fn() -> int:\n    return 1\n"
    )
    res = runner.invoke(app, ["sync", "--deep", *opts])
    third = scip_lines(res.output)
    assert third[0].startswith("scip backend: indexed")
    assert third[1] == "scip frontend: reused"

    res = runner.invoke(app, ["compare", "--deep", *opts])
    assert res.exit_code == 1, res.output
    assert "dead_symbols.py: " in res.output
    assert "dead_symbols: 8 -> 9" in res.output

    res = runner.invoke(app, ["sync", "--deep", "--force", *opts])
    assert all("indexed" in line for line in scip_lines(res.output))

    (data / "meta.json").write_text("{nope", encoding="utf-8")
    res = runner.invoke(app, ["sync", "--deep", *opts])
    assert res.exit_code == 2
    assert "meta.json is corrupt" in res.output
