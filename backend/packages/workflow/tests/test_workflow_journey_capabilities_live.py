from collections.abc import Generator

import pytest
from live_net_steps import (
    step_embed_errors,
    step_github_errors,
    step_path_escape,
    step_web_and_files,
    step_x_posts,
    step_youtube_errors,
)
from live_support import require_dokobot_bridge
from live_workflow import Live, live_session

pytestmark = pytest.mark.live


@pytest.fixture
def live() -> Generator[Live]:
    require_dokobot_bridge()
    with live_session() as session:
        yield session


def test_capabilities_network_journey(live: Live) -> None:
    step_web_and_files(live)
    step_path_escape(live)
    step_youtube_errors()
    step_github_errors()
    step_x_posts(live)
    step_embed_errors(live)
    live.cleanup()
