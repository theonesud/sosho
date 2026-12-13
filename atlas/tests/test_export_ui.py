import json
from pathlib import Path

from atlas.db import connect, reset
from atlas.export_ui import export_ui_snapshot


def test_export_ui_snapshot_writes_atomic_json(tmp_path: Path) -> None:
    data = tmp_path / ".atlas"
    con = connect(data / "world.duckdb")
    try:
        reset(con)
        con.execute(
            "INSERT INTO modules VALUES ('py', 'backend/app.py', 'backend', 10), "
            "('ts', 'frontend/app.tsx', 'frontend', 20)"
        )
        con.execute(
            "INSERT INTO module_edges VALUES ('py', 'backend/app.py', 'backend/rt.py', false, 1)"
        )
        con.execute(
            "INSERT INTO api_edges VALUES "
            "('backend', 'GET', '/health', '/health', 'backend/health.py', 5)"
        )
        con.execute(
            "INSERT INTO diagnostics VALUES "
            "('ruff', 'I001', 'I', 'sort imports', 'backend/app.py', 1, 'backend')"
        )
        con.execute(
            "INSERT INTO symbols VALUES "
            "('py', 's1', 'function', 'create', 'backend/app.py', 8, 9), "
            "('py', 's2', 'function', 'helper', 'backend/rt.py', 2, 5)"
        )
        con.execute("INSERT INTO symbol_refs VALUES ('py', 's2', 'backend/app.py', 9, 'ref', 's1')")
        out = export_ui_snapshot(con, data, deep=True)
    finally:
        con.close()

    assert out == data / "ui.json"
    assert out.is_file()
    assert not (data / "ui.json.tmp").exists()

    payload = json.loads(out.read_text(encoding="utf-8"))
    assert payload["meta"]["deep"] is True
    assert payload["meta"]["counts"]["modules"] == 2
    assert payload["meta"]["counts"]["module_edges"] == 1
    assert payload["meta"]["counts"]["diagnostics"] == 1
    assert payload["meta"]["counts"]["orphan_endpoints"] == 1
    assert len(payload["units"]) == 2
    assert len(payload["modules"]) == 2
    assert len(payload["symbols"]) == 2
    by_sym = {s["symbol"]: s for s in payload["symbols"]}
    assert by_sym["s1"]["name"] == "create"
    assert by_sym["s1"]["fan_out"] == 1
    assert by_sym["s1"]["fan_in"] == 0
    assert by_sym["s2"]["fan_in"] == 1
    assert by_sym["s2"]["fan_out"] == 0
    idx_by_sym = {s["symbol"]: idx for idx, s in enumerate(payload["symbols"])}
    assert payload["symbol_edges"] == [
        {
            "lang": "py",
            "src": idx_by_sym["s1"],
            "dst": idx_by_sym["s2"],
            "role": "ref",
            "line": 9,
            "count": 1,
        }
    ]
