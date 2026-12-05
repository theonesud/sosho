import asyncio
from pathlib import Path

from api_support import leftover_rows
from flow_worker import failure, optional_start, run_and_rerun
from sosho_flow import FlowStore


def test_engine_runs_journey(tmp_path: Path) -> None:
    asyncio.run(run_and_rerun(tmp_path))
    asyncio.run(failure(tmp_path))
    asyncio.run(optional_start(tmp_path))
    store = FlowStore(f"sqlite:///{tmp_path / 'flow.sqlite'}")
    try:
        assert leftover_rows(store.engine) == {}
    finally:
        store.close()
