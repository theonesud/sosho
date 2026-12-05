import asyncio
from pathlib import Path

from api_support import leftover_rows
from workflow_worker import failure, optional_start, run_and_rerun

from backend.database.workflow.store import WorkflowStore


def test_engine_runs_journey(tmp_path: Path) -> None:
    asyncio.run(run_and_rerun(tmp_path))
    asyncio.run(failure(tmp_path))
    asyncio.run(optional_start(tmp_path))
    store = WorkflowStore(f"sqlite:///{tmp_path / 'workflow.sqlite'}")
    try:
        assert leftover_rows(store.engine) == {}
    finally:
        store.close()
