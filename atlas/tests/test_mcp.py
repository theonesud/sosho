import asyncio
from pathlib import Path

from atlas.cli import app
from atlas.mcp_server import atlas_audit, atlas_query, atlas_verify, build_server
from repo_copy import copy_repo
from typer.testing import CliRunner


def test_mcp_tools_and_execution(tmp_path: Path) -> None:
    server = build_server()
    tools = {tool.name for tool in asyncio.run(server.list_tools())}
    assert tools == {
        "atlas_audit",
        "atlas_map",
        "atlas_slice",
        "atlas_blast",
        "atlas_codemod",
        "atlas_verify",
        "atlas_query",
    }

    repo = copy_repo(tmp_path)
    data = tmp_path / ".atlas"
    res = CliRunner().invoke(app, ["sync", "--root", str(repo), "--data", str(data)])
    assert res.exit_code == 0, res.output

    audit_out = atlas_audit(data=str(data))
    assert "api_drift.broken_call: 2" in audit_out

    query_out = atlas_query("SELECT count(*) AS n FROM modules", data=str(data))
    assert query_out.splitlines() == ["n", "24"]

    verify_out = atlas_verify(root=str(repo), data=str(data))
    assert "sync: ok" in verify_out
