import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import quote

import psycopg
import pytest
from psycopg import sql
from sqlalchemy.engine import make_url

from tests.conftest import container_env

WORKER = Path(__file__).parent / "flow_worker.py"


def _run_scenario(name: str, folder: Path, env: dict[str, str] | None = None) -> None:
    done = subprocess.run(  # noqa: S603
        [sys.executable, str(WORKER), name, str(folder)],
        env={**os.environ, **(env or {})},
        capture_output=True,
        text=True,
        check=False,
        timeout=120,
    )
    assert done.returncode == 0, done.stderr[-3000:]


@pytest.mark.parametrize(
    "scenario", ["run_and_rerun", "failure", "parallel", "optional_start", "agent_queue"]
)
def test_runner_scenarios_pass_in_a_separate_process(scenario: str, tmp_path: Path) -> None:
    _run_scenario(scenario, tmp_path)


def _postgres_url() -> str:
    password = os.environ.get("SOSHO_PG_PASSWORD", "") or container_env(
        "sosho-postgres-1", "POSTGRES_PASSWORD"
    )
    if not password:
        pytest.skip("The Postgres password is not available. Run make setup, then make up.")
    port = os.environ.get("SOSHO_POSTGRES_PORT", "5432")
    return f"postgresql://postgres:{quote(password, safe='')}@127.0.0.1:{port}/sosho_flow_test"


def _create_database(url: str) -> None:
    parsed = make_url(url)
    admin = parsed.set(drivername="postgresql", database="postgres")
    try:
        with psycopg.connect(admin.render_as_string(hide_password=False), autocommit=True) as conn:
            query = "SELECT 1 FROM pg_database WHERE datname = %s"
            if conn.execute(query, (parsed.database,)).fetchone() is None:
                conn.execute(
                    sql.SQL("CREATE DATABASE {}").format(sql.Identifier("sosho_flow_test"))
                )
    except psycopg.OperationalError as error:
        message = f"Postgres is not reachable: {error}"
        if os.environ.get("LIVE_STRICT") == "1":
            pytest.fail(message)
        pytest.skip(message)


@pytest.mark.integration
def test_runner_scenario_passes_on_the_live_postgres(tmp_path: Path) -> None:
    url = _postgres_url()
    _create_database(url)
    _run_scenario("run_and_rerun", tmp_path, {"FLOW_TEST_DB_URL": url})
