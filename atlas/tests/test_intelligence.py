import json
import sqlite3
from pathlib import Path

from atlas.cli import app
from atlas.db import connect
from atlas.ingest.intent import target_hash
from atlas.ingest.shell import run
from repo_copy import copy_repo
from typer.testing import CliRunner


def make_cochange_history(repo: Path) -> None:
    for idx in range(2):
        api_file = repo / "backend" / "api.py"
        compose_file = repo / "compose.yaml"
        test_file = repo / "frontend" / "cochange.test.ts"
        api_file.write_text(
            api_file.read_text(encoding="utf-8") + f"\n# c{idx}\n", encoding="utf-8"
        )
        compose_file.write_text(
            compose_file.read_text(encoding="utf-8") + f"\n# c{idx}\n", encoding="utf-8"
        )
        test_file.write_text(f"export const t{idx} = {idx};\n", encoding="utf-8")
        run(["git", "add", "backend/api.py", "compose.yaml", "frontend/cochange.test.ts"], repo)
        run(["git", "commit", "-m", f"cochange {idx}"], repo)


def write_coverage_fixtures(repo: Path) -> None:
    cov_db = repo / ".coverage"
    db = sqlite3.connect(cov_db)
    try:
        db.execute("CREATE TABLE file (id INTEGER PRIMARY KEY, path TEXT)")
        db.execute("CREATE TABLE context (id INTEGER PRIMARY KEY, context TEXT)")
        db.execute("CREATE TABLE line_bits (file_id INTEGER, context_id INTEGER, numbits BLOB)")
        db.execute("INSERT INTO file VALUES (1, 'backend/api.py')")
        db.execute("INSERT INTO context VALUES (1, 'backend/tests/test_api.py::test_health')")
        db.execute("INSERT INTO line_bits VALUES (1, 1, ?)", (b"\x07",))
        db.commit()
    finally:
        db.close()
    ts_cov = repo / "frontend" / "coverage" / "coverage-final.json"
    ts_cov.parent.mkdir(parents=True, exist_ok=True)
    ts_cov.write_text(
        json.dumps({"frontend/api.ts": {"s": {"0": 2, "1": 0}}}),
        encoding="utf-8",
    )


def write_intent_fixtures(repo: Path, data: Path) -> None:
    data.mkdir(parents=True, exist_ok=True)
    fresh_hash = target_hash(repo, "backend/api.py")
    (data / "intent.yaml").write_text(
        f"- id: api-entry\n"
        f"  target: backend/api.py\n"
        f"  target_hash: {fresh_hash}\n"
        f"  summary: FastAPI entrypoint mounts all routers.\n"
        f"  constraints: Keep /health unauthenticated.\n"
        f"- id: stale-note\n"
        f"  target: backend/settings.py\n"
        f"  target_hash: deadbeef\n"
        f"  summary: Settings loader.\n",
        encoding="utf-8",
    )
    adr = repo / "docs" / "adr" / "001-api.md"
    adr.parent.mkdir(parents=True, exist_ok=True)
    adr.write_text(
        f"---\nid: adr-001\ntarget: backend/api.py\ntarget_hash: {fresh_hash}\n"
        f"summary: Keep router prefix stable.\n---\n# ADR 001\n",
        encoding="utf-8",
    )


def test_intelligence_journey(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    data = tmp_path / ".atlas"
    opts = ["--root", str(repo), "--data", str(data)]
    runner = CliRunner()

    make_cochange_history(repo)
    write_coverage_fixtures(repo)
    write_intent_fixtures(repo, data)

    res = runner.invoke(app, ["sync", "--deep", *opts])
    assert res.exit_code == 0, res.output

    con = connect(data / "world.duckdb")
    try:
        hidden = con.execute("SELECT file_a, file_b FROM v_hidden_coupling").fetchall()
        assert ("backend/api.py", "compose.yaml") in hidden
        assert not any("cochange.test.ts" in pair for pair in hidden)
        untested_api = con.execute(
            "SELECT count(*) FROM v_untested WHERE file = 'backend/api.py'"
        ).fetchone()
        assert untested_api == (0,)
        cov_rows = con.execute("SELECT DISTINCT lang FROM test_coverage").fetchall()
        cov_langs = {r[0] for r in cov_rows}
        assert cov_langs == {"py", "ts"}
        stale = con.execute("SELECT id FROM v_stale_intent").fetchall()
        assert stale == [("stale-note",)]
    finally:
        con.close()

    res = runner.invoke(app, ["why", "backend/api.py", "--data", str(data)])
    assert res.exit_code == 0, res.output
    assert "api-entry" in res.output
    assert "Keep /health unauthenticated." in res.output
    assert "compose.yaml" in res.output

    res = runner.invoke(app, ["hotspots", "--data", str(data)])
    assert res.exit_code == 0, res.output
    assert "== Untested hotspots" in res.output

    res = runner.invoke(app, ["audit", "--data", str(data)])
    assert res.exit_code == 0, res.output
    assert "== Stale intent ==" in res.output
    assert "stale-note" in res.output

    health_file = repo / "backend" / "routes" / "health.py"
    health_file.write_text(health_file.read_text(encoding="utf-8") + "\n# edit\n", encoding="utf-8")
    res = runner.invoke(app, ["test-affected", *opts])
    assert res.exit_code == 0, res.output
    assert "<vitest>" in res.output

    api_file = repo / "backend" / "api.py"
    api_file.write_text(api_file.read_text(encoding="utf-8") + "\n# edit\n", encoding="utf-8")
    res = runner.invoke(app, ["test-affected", *opts])
    assert res.exit_code == 0, res.output
    assert "backend/tests/test_api.py::test_health" in res.output

    res = runner.invoke(app, ["blast", "backend/api.py", "--data", str(data)])
    assert res.exit_code == 0, res.output
    assert "== Context & Warnings ==" in res.output
