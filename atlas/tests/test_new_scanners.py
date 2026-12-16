import json
from pathlib import Path

from atlas.config import Config
from atlas.db import connect, reset
from atlas.export_ui import build_ui_snapshot
from atlas.ingest import accessibility, performance, prod_errors, security, shell


def _init_git_repo(root: Path) -> None:
    shell.run_result(["git", "init", "-q"], root)
    shell.run_result(["git", "config", "user.email", "test@example.com"], root)
    shell.run_result(["git", "config", "user.name", "Test"], root)


def test_new_scanners_and_export(tmp_path: Path) -> None:
    _init_git_repo(tmp_path)
    fake_aws = "AKIA" + "1234567890ABCDEF"
    (tmp_path / "app.py").write_text(
        'import yaml\nAWS_KEY = "__KEY__"\n'
        'async def run(db):\n    time.sleep(1)\n    db.execute(f"SELECT * FROM users")\n'.replace(
            "__KEY__", fake_aws
        ),
        encoding="utf-8",
    )
    (tmp_path / "page.tsx").write_text(
        'import * as icons from "lucide-react";\n'
        'export function Page() { return <div onClick={() => {}}><img src="/a.png" /></div>; }\n',
        encoding="utf-8",
    )
    (tmp_path / "package.json").write_text(
        json.dumps({"dependencies": {"badpkg": "*"}}),
        encoding="utf-8",
    )
    (tmp_path / "errors.log").write_text("ERROR at app.py:3 boom\n", encoding="utf-8")

    data_dir = tmp_path / ".atlas"
    con = connect(data_dir / "world.duckdb")
    try:
        reset(con)
        con.execute("INSERT INTO modules VALUES ('py', 'app.py', 'app', 5)")
        con.execute("INSERT INTO modules VALUES ('ts', 'page.tsx', 'page', 2)")

        cfg = Config()
        assert security.ingest(con, tmp_path, cfg) >= 2
        assert performance.ingest(con, tmp_path, cfg) >= 2
        assert accessibility.ingest(con, tmp_path, cfg) >= 2
        assert prod_errors.ingest(con, tmp_path, cfg, data_dir) == 1

        snap = build_ui_snapshot(con, deep=False, repo_name="demo")
        assert len(snap["security_issues"]) >= 2
        assert len(snap["perf_issues"]) >= 2
        assert len(snap["a11y_issues"]) >= 2
        assert len(snap["prod_errors"]) == 1
        assert snap["meta"]["counts"]["prod_errors"] == 1
    finally:
        con.close()
