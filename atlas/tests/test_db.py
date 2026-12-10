from pathlib import Path

from atlas.db import connect, reset


def test_drift_views_journey(tmp_path: Path) -> None:
    con = connect(tmp_path / ".atlas" / "world.duckdb")
    try:
        reset(con)

        con.executemany(
            "INSERT INTO env_vars VALUES (?, ?, ?, ?)",
            [
                ("DB_URL", "read_py", "a.py", 1),
                ("DB_URL", "defined_compose", "compose.yaml", 2),
                ("MISSING", "read_ts", "b.ts", 3),
                ("DEAD", "defined_env_example", ".env.example", 4),
                ("NEXT_PUBLIC_API_KEY", "read_ts", "c.ts", 5),
                ("NEXT_PUBLIC_API_KEY", "defined_compose", "compose.yaml", 6),
                ("NEXT_PUBLIC_NAME", "read_ts", "c.ts", 7),
                ("NEXT_PUBLIC_NAME", "defined_compose", "compose.yaml", 8),
            ],
        )
        assert con.execute("SELECT * FROM v_env_drift ORDER BY issue, name").fetchall() == [
            ("dead_in_infra", "DEAD", ".env.example", 4),
            ("missing_in_infra", "MISSING", "b.ts", 3),
            ("public_secret", "NEXT_PUBLIC_API_KEY", "c.ts", 5),
            ("public_secret", "NEXT_PUBLIC_API_KEY", "compose.yaml", 6),
        ]

        con.executemany(
            "INSERT INTO api_edges VALUES (?, ?, ?, ?, ?, ?)",
            [
                ("backend", "GET", "/api/a", "/api/a", "s.py", 1),
                ("backend", "POST", "/api/b", "/api/b", "s.py", 2),
                ("backend", "GET", "/api/orphan", "/api/orphan", "s.py", 3),
                ("frontend", "GET", "/api/a", "/api/a", "x.ts", 4),
                ("frontend", None, "/api/b", "/api/b", "x.ts", 5),
                ("frontend", "GET", "/api/b", "/api/b", "x.ts", 6),
                ("frontend", "GET", "/api/gone", "/api/gone", "x.ts", 7),
            ],
        )
        assert con.execute("SELECT * FROM v_api_drift ORDER BY issue, path_norm").fetchall() == [
            ("broken_call", "GET", "/api/b", "x.ts", 6),
            ("broken_call", "GET", "/api/gone", "x.ts", 7),
            ("orphan_endpoint", "GET", "/api/orphan", "s.py", 3),
        ]

        con.executemany(
            "INSERT INTO diagnostics VALUES (?, ?, ?, ?, ?, ?, ?)",
            [
                ("ruff", "E1", "style", "m", "a.py", 1, "backend"),
                ("ruff", "E1", "style", "m", "b.py", 2, "backend"),
                ("pyright", "R1", "types", "m", "c.py", 3, "backend"),
            ],
        )
        assert con.execute("SELECT * FROM v_tightening_summary").fetchall() == [
            ("ruff", "style", "backend", 2),
            ("pyright", "types", "backend", 1),
        ]

        reset(con)
        counts = con.execute(
            "SELECT (SELECT count(*) FROM api_edges), (SELECT count(*) FROM env_vars),"
            " (SELECT count(*) FROM infra_wiring), (SELECT count(*) FROM diagnostics)"
        ).fetchone()
        assert counts == (0, 0, 0, 0)
    finally:
        con.close()
