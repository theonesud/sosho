import shutil
from collections.abc import Generator

import pytest
from live_code_steps import (
    step_failures,
    step_files,
    step_parallel,
    step_rerun_while_running,
    step_runs,
    step_sandbox_direct,
)
from live_flow import Live, live_session
from live_support import require_tool
from sosho_flow.host_settings import HostSettings
from sosho_flow.run_folder import run_folder

pytestmark = pytest.mark.live


@pytest.fixture
def live() -> Generator[Live]:
    require_tool("docker")
    with live_session() as session:
        yield session


def test_code_sandbox_journey(live: Live) -> None:
    step_runs(live)
    step_failures(live)
    step_files(live)
    folder = run_folder(HostSettings().runs_dir, f"{live.prefix}-direct")
    try:
        step_sandbox_direct(folder)
    finally:
        shutil.rmtree(folder, ignore_errors=True)
    assert not folder.exists()
    step_rerun_while_running(live)
    step_parallel(live)
    live.cleanup()
