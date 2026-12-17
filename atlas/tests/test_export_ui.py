import json
from pathlib import Path

from atlas.db import connect, reset
from atlas.export_ui import UiExportOptions, export_ui_snapshot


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
        con.execute("INSERT INTO env_vars VALUES ('API_KEY', 'read_py', 'backend/app.py', 3)")
        con.execute(
            "INSERT INTO git_cochange VALUES ('backend/app.py', 'frontend/app.tsx', 4, 0.75)"
        )
        con.execute(
            "INSERT INTO symbols VALUES "
            "('py', 's1', 'function', 'create', 'backend/app.py', 8, 9), "
            "('py', 's2', 'function', 'helper', 'backend/rt.py', 2, 5), "
            "('py', 's3', 'class', 'Svc', 'backend/app.py', 1, 7), "
            "('py', 'local:backend/app.py:0', 'local_variable', 'tmp', 'backend/app.py', 8, 9)"
        )
        con.execute("INSERT INTO symbol_refs VALUES ('py', 's2', 'backend/app.py', 9, 'ref', 's1')")
        out = export_ui_snapshot(con, data, deep=True)
        filtered = export_ui_snapshot(
            con,
            tmp_path / ".atlas-filtered",
            deep=True,
            options=UiExportOptions(hotspot_min_score=50.0, ignore_routes=("/health",)),
        )
    finally:
        con.close()

    filtered_payload = json.loads(filtered.read_text(encoding="utf-8"))
    assert filtered_payload["meta"]["counts"]["orphan_endpoints"] == 0
    assert filtered_payload["api_drift"] == []
    assert filtered_payload["hotspots"] == []

    assert out == data / "ui.json"
    assert out.is_file()
    assert not (data / "ui.json.tmp").exists()

    payload = json.loads(out.read_text(encoding="utf-8"))
    assert payload["meta"]["deep"] is True
    assert payload["meta"]["counts"]["modules"] == 2
    assert payload["meta"]["counts"]["module_edges"] == 1
    assert "diagnostics" not in payload
    assert "diagnostics" not in payload["meta"]["counts"]
    assert payload["meta"]["counts"]["orphan_endpoints"] == 1
    assert payload["meta"]["counts"]["env_drift"] == 1
    assert payload["meta"]["counts"]["hidden_coupling"] == 1
    assert len(payload["env_drift"]) == 1
    assert len(payload["hidden_coupling"]) == 1
    assert len(payload["units"]) == 2
    assert len(payload["modules"]) == 2
    assert len(payload["symbols"]) == 4
    by_sym = {s["symbol"]: s for s in payload["symbols"]}
    assert by_sym["s1"]["name"] == "create"
    assert by_sym["s1"]["kind"] == "function"
    assert by_sym["s1"]["is_local"] is False
    assert by_sym["s1"]["fan_out"] == 1
    assert by_sym["s1"]["fan_in"] == 0
    assert by_sym["s2"]["fan_in"] == 1
    assert by_sym["s2"]["fan_out"] == 0
    assert by_sym["s3"]["kind"] == "type"
    assert by_sym["local:backend/app.py:0"]["kind"] == "variable"
    assert by_sym["local:backend/app.py:0"]["is_local"] is True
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


def test_export_ui_snapshot_emits_threshold_overrides(tmp_path: Path) -> None:
    con = connect(tmp_path / "world.duckdb")
    try:
        reset(con)
        plain = export_ui_snapshot(con, tmp_path / "plain", deep=False)
        with_thresholds = export_ui_snapshot(
            con,
            tmp_path / "with-thresholds",
            deep=False,
            options=UiExportOptions(
                thresholds={"untested_threshold": 500, "ignore_routes": ["/health"]}
            ),
        )
    finally:
        con.close()

    plain_payload = json.loads(plain.read_text(encoding="utf-8"))
    assert "thresholds" not in plain_payload["meta"]
    custom_payload = json.loads(with_thresholds.read_text(encoding="utf-8"))
    assert custom_payload["meta"]["thresholds"] == {
        "untested_threshold": 500,
        "ignore_routes": ["/health"],
    }
