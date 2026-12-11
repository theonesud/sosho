from pathlib import Path

from atlas.cli import app
from repo_copy import copy_repo
from typer.testing import CliRunner


def test_codemod_dry_run_auto_rollback_and_apply(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    data = tmp_path / ".atlas"
    runner = CliRunner()

    script = tmp_path / "rename_helper.py"
    script.write_text(
        "from pathlib import Path\n"
        "import libcst as cst\n"
        "p = Path('backend/core/util.py')\n"
        "t = cst.parse_module(p.read_text(encoding='utf-8'))\n"
        "class R(cst.CSTTransformer):\n"
        "    def leave_Name(self, o, u):\n"
        "        return u.with_changes(value='used_helper_v2') if o.value == 'used_helper' else u\n"
        "p.write_text(t.visit(R()).code, encoding='utf-8')\n",
        encoding="utf-8",
    )
    util = repo / "backend" / "core" / "util.py"
    original = util.read_text(encoding="utf-8")

    res = runner.invoke(
        app,
        ["codemod", str(script), "--dry-run", "--root", str(repo), "--data", str(data)],
    )
    assert res.exit_code == 0, res.output
    assert "codemod dry-run (rolled_back=True)" in res.output
    assert util.read_text(encoding="utf-8") == original

    res = runner.invoke(
        app,
        ["codemod", str(script), "--root", str(repo), "--data", str(data)],
    )
    assert res.exit_code == 0, res.output
    assert "codemod applied (rolled_back=False)" in res.output
    assert "used_helper_v2" in util.read_text(encoding="utf-8")

    rule = tmp_path / "break_api.yml"
    rule.write_text(
        "id: break-api\n"
        "language: typescript\n"
        "rule:\n"
        '  pattern: get("/items")\n'
        'fix: get("/items_broken")\n',
        encoding="utf-8",
    )
    api_ts = repo / "frontend" / "api.ts"
    api_before = api_ts.read_text(encoding="utf-8")
    res = runner.invoke(
        app,
        [
            "codemod",
            str(rule),
            "--auto-rollback",
            "--root",
            str(repo),
            "--data",
            str(data),
        ],
    )
    assert res.exit_code == 1, res.output
    assert "codemod regression detected (rolled_back=True)" in res.output
    assert api_ts.read_text(encoding="utf-8") == api_before
