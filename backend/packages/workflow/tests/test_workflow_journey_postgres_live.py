import asyncio
from pathlib import Path

import live_database_steps as database
import pytest
from live_rows import (
    database_exists,
    database_url,
    drop_database,
    recreate_database,
    table_counts,
)
from workflow_worker import failure, optional_start, run_and_rerun

pytestmark = pytest.mark.live
TEST_DB = "sosho_workflow_test"


def test_postgres_engine_journey(tmp_path: Path) -> None:
    recreate_database(TEST_DB)
    url = database_url(TEST_DB)
    try:
        asyncio.run(run_and_rerun(tmp_path, url))
        asyncio.run(failure(tmp_path, url))
        asyncio.run(optional_start(tmp_path, url))
        database.step_two_saves_on_the_same_base_version_conflict_at_the_unique_key(TEST_DB)
        assert table_counts(TEST_DB) == {}
    finally:
        drop_database(TEST_DB)
    assert not database_exists(TEST_DB)


def test_ensure_database_journey() -> None:
    database.step_ensure_database_creates_a_missing_database()
