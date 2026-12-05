import asyncio
from pathlib import Path

import pytest
from flow_worker import failure, optional_start, run_and_rerun
from live_rows import (
    database_exists,
    database_url,
    drop_database,
    recreate_database,
    table_counts,
)

pytestmark = pytest.mark.live
TEST_DB = "sosho_flow_test"


def test_postgres_engine_journey(tmp_path: Path) -> None:
    recreate_database(TEST_DB)
    url = database_url(TEST_DB)
    try:
        asyncio.run(run_and_rerun(tmp_path, url))
        asyncio.run(failure(tmp_path, url))
        asyncio.run(optional_start(tmp_path, url))
        assert table_counts(TEST_DB) == {}
    finally:
        drop_database(TEST_DB)
    assert not database_exists(TEST_DB)
