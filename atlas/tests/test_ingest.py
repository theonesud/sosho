from pathlib import Path

import pytest
from atlas.config import load_config
from atlas.db import connect, reset
from atlas.ingest import backend, frontend, infra, linters
from atlas.ingest.files import walk_files
from atlas.ingest.paths import normalize
from repo_copy import copy_repo


def test_ingest_journey(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    (repo / "backend" / "unused.py").write_text("import json\n", encoding="utf-8")
    legacy = repo / "packages" / "yue2" / "app.py"
    legacy.parent.mkdir(parents=True)
    legacy.write_text('@app.get("/legacy")\ndef legacy() -> None: ...\n', encoding="utf-8")
    config = load_config(repo)
    (repo / "generated").mkdir()
    (repo / "generated" / "skip.py").write_text('@app.get("/skip")\ndef skip() -> None: ...\n')
    assert "generated/skip.py" not in set(walk_files(repo, config))
    with pytest.raises(RuntimeError, match="not a git work tree"):
        list(walk_files(tmp_path, config))
    assert "packages/yue2/app.py" not in set(walk_files(repo, config))
    assert normalize("/api/runs/${id}/?limit=${n}", config.api_prefix) == "/runs/{param}"
    assert normalize("/runs/{run_id:path}/") == "/runs/{param}"
    assert "frontend/api.ts" in set(walk_files(repo, config))

    con = connect(tmp_path / ".atlas" / "world.duckdb")
    try:
        reset(con)
        assert backend.ingest(con, repo, config) == 12
        assert frontend.ingest(con, repo, config) == 12
        assert infra.ingest(con, repo, config) == 19
        lint = linters.ingest(con, repo, config)
        assert lint.failed == []
        assert "ruff" not in lint.skipped

        assert con.execute("SELECT * FROM v_api_drift ORDER BY issue, path_norm").fetchall() == [
            ("broken_call", "GET", "/workflow/missing", "frontend/api.ts", 12),
            ("broken_call", None, "/workflow/runs/{param}/events", "frontend/api.ts", 20),
            (
                "orphan_endpoint",
                "POST",
                "/workflow/runs/{param}/cancel",
                "backend/routes/workflow/runs.py",
                11,
            ),
        ]
        assert con.execute("SELECT * FROM v_env_drift ORDER BY issue, name, file").fetchall() == [
            ("dead_in_infra", "BUILD_STAMP", "Dockerfile", 2),
            ("dead_in_infra", "NOISE", "compose.yaml", 15),
            ("dead_in_infra", "UNUSED_EXAMPLE", ".env.example", 4),
            ("missing_in_infra", "APP_SECRET_KEY", "backend/settings.py", 15),
            ("missing_in_infra", "APP_SECRET_KEY", "compose.yaml", 15),
            ("missing_in_infra", "APP_TOKEN_SRC", "compose.yaml", 7),
            ("missing_in_infra", "VITE_TITLE", "frontend/env.ts", 1),
            ("public_secret", "VITE_API_KEY", ".env.example", 3),
            ("public_secret", "VITE_API_KEY", "frontend/env.ts", 2),
        ]
        assert con.execute(
            "SELECT DISTINCT name FROM env_vars WHERE role = 'read_py' ORDER BY name"
        ).fetchall() == [
            ("APP_DB_URL",),
            ("APP_MODE",),
            ("APP_POLL",),
            ("APP_REGION",),
            ("APP_SECRET_KEY",),
            ("APP_TOKEN",),
        ]
        assert con.execute(
            "SELECT kind, service, key, value FROM infra_wiring ORDER BY kind, service, key"
        ).fetchall() == [
            ("expose", "Dockerfile", "port", "8000"),
            (
                "healthcheck",
                "Dockerfile",
                "cmd",
                'CMD ["curl", "-f", "http://localhost:8000/health"]',
            ),
            ("healthcheck", "api", "test", "CMD curl -f http://localhost:8000/health"),
            ("ports", "api", "port", "8000:8000"),
            ("service", "api", "build", "."),
            ("service", "worker", "image", "python:3.13"),
        ]
        assert con.execute(
            "SELECT category, file, line, top_dir FROM diagnostics WHERE code = 'F401'"
        ).fetchall() == [("F", "backend/unused.py", 1, "backend")]

        (repo / "ruff.custom.toml").write_text('[lint]\nignore = ["F401"]\n', encoding="utf-8")
        (repo / "atlas.toml").write_text('ruff_config = "ruff.custom.toml"\n', encoding="utf-8")
        con.execute("DELETE FROM diagnostics")
        linters.ingest(con, repo, load_config(repo))
        assert con.execute("SELECT * FROM diagnostics WHERE code = 'F401'").fetchall() == []
    finally:
        con.close()
