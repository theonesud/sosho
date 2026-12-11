import json
from pathlib import Path

from atlas.cli import app
from atlas.openapi_sync import export_openapi
from repo_copy import copy_repo
from typer.testing import CliRunner


def test_sync_contracts_and_export(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    data = tmp_path / ".atlas"
    runner = CliRunner()

    res = runner.invoke(app, ["sync-contracts", "--root", str(repo), "--data", str(data)])
    assert res.exit_code == 2
    assert "openapi_app" in res.output

    stub = repo / "backend" / "stub_app.py"
    stub.write_text(
        "class App:\n"
        "    def openapi(self) -> dict[str, object]:\n"
        '        return {"openapi": "3.1.0", "info": {"title": "stub", "version": "1.0"}}\n'
        "app = App()\n",
        encoding="utf-8",
    )
    out_json = data / "openapi.json"
    export_openapi(repo, "backend.stub_app:app", out_json)
    loaded = json.loads(out_json.read_text(encoding="utf-8"))
    assert loaded["openapi"] == "3.1.0"
    assert loaded["info"]["title"] == "stub"
