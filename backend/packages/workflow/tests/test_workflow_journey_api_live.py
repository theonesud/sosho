from collections.abc import Generator

import pytest
from live_api_steps import (
    step_agent_bash,
    step_catalog,
    step_human_cancel,
    step_human_reply,
    step_save_run_rerun,
    step_sub_workflow,
)
from live_workflow import Live, live_session

pytestmark = pytest.mark.live


@pytest.fixture
def live() -> Generator[Live]:
    with live_session() as session:
        yield session


def test_running_api_journey(live: Live) -> None:
    step_catalog(live)
    step_save_run_rerun(live)
    step_sub_workflow(live)
    step_human_reply(live)
    step_human_cancel(live)
    step_agent_bash(live)
    live.cleanup()
