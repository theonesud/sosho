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


def test_codemod_forwarded_args_and_ts_morph(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    data = tmp_path / ".atlas"
    runner = CliRunner()

    template = (
        Path(__file__).resolve().parents[1]
        / "src"
        / "atlas"
        / "templates"
        / "codemods"
        / "py_extract_service.py"
    )
    res = runner.invoke(
        app,
        [
            "codemod",
            str(template),
            "--root",
            str(repo),
            "--data",
            str(data),
            "--",
            "--old",
            "used_helper",
            "--new",
            "used_helper_v3",
            "backend/core/util.py",
        ],
    )
    assert res.exit_code == 0, res.output
    assert "used_helper_v3" in (repo / "backend" / "core" / "util.py").read_text(encoding="utf-8")

    ts_script = tmp_path / "ts_rename.ts"
    ts_script.write_text(
        'import { Project } from "ts-morph";\n'
        'const project = new Project({ tsConfigFilePath: "frontend/tsconfig.json" });\n'
        'const sf = project.addSourceFileAtPath("frontend/env.ts");\n'
        'sf.addStatements("export const CODEMOD_MARK = 1;");\n'
        "project.saveSync();\n",
        encoding="utf-8",
    )
    res = runner.invoke(
        app,
        ["codemod", str(ts_script), "--root", str(repo), "--data", str(data)],
    )
    assert res.exit_code == 0, res.output
    assert "CODEMOD_MARK" in (repo / "frontend" / "env.ts").read_text(encoding="utf-8")


def test_codemod_rope_move_module(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    data = tmp_path / ".atlas"
    runner = CliRunner()

    pkg_a = repo / "backend" / "pkg_a"
    pkg_b = repo / "backend" / "pkg_b"
    pkg_a.mkdir(parents=True)
    pkg_b.mkdir(parents=True)
    (repo / "backend" / "__init__.py").write_text("", encoding="utf-8")
    (pkg_a / "__init__.py").write_text("", encoding="utf-8")
    (pkg_b / "__init__.py").write_text("", encoding="utf-8")
    (pkg_a / "helper.py").write_text("def ping() -> int:\n    return 1\n", encoding="utf-8")
    caller = repo / "backend" / "caller.py"
    caller.write_text("from backend.pkg_a.helper import ping\n\nVAL = ping()\n", encoding="utf-8")

    template = (
        Path(__file__).resolve().parents[1]
        / "src"
        / "atlas"
        / "templates"
        / "codemods"
        / "py_move_module.py"
    )
    res = runner.invoke(
        app,
        [
            "codemod",
            str(template),
            "--root",
            str(repo),
            "--data",
            str(data),
            "--",
            "--src",
            "backend/pkg_a/helper.py",
            "--dst",
            "backend/pkg_b",
        ],
    )
    assert res.exit_code == 0, res.output
    assert (pkg_b / "helper.py").is_file()
    assert not (pkg_a / "helper.py").exists()
    assert "from backend.pkg_b.helper import ping" in caller.read_text(encoding="utf-8")
