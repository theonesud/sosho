import os
import subprocess
import sys
from pathlib import Path

import pytest

WORKER = Path(__file__).parent / "api_worker.py"
SCENARIOS = [
    "save",
    "catalog",
    "run",
    "rerun_async",
    "webhook",
    "schedule",
    "code_parse",
    "code_library",
    "code_nodes",
    "human_reply",
    "human_reject",
    "human_refused",
    "human_cancel",
    "human_late",
    "sub_nested",
    "sub_failure",
    "sub_reject",
    "sub_update",
    "human_repair",
    "human_repair_again",
]


@pytest.mark.parametrize("scenario", SCENARIOS)
def test_flow_api_scenarios_pass_in_a_separate_process(scenario: str, tmp_path: Path) -> None:
    done = subprocess.run(  # noqa: S603
        [sys.executable, str(WORKER), scenario, str(tmp_path)],
        env=os.environ.copy(),
        capture_output=True,
        text=True,
        check=False,
        timeout=120,
    )
    assert done.returncode == 0, done.stderr[-3000:]
