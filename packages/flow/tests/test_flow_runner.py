import subprocess
import sys
from pathlib import Path

import pytest

WORKER = Path(__file__).parent / "flow_worker.py"


def _run_scenario(name: str, folder: Path) -> None:
    done = subprocess.run(  # noqa: S603
        [sys.executable, str(WORKER), name, str(folder)],
        capture_output=True,
        text=True,
        check=False,
        timeout=120,
    )
    assert done.returncode == 0, done.stderr[-3000:]


@pytest.mark.parametrize("scenario", ["run_and_rerun", "failure"])
def test_runner_scenarios_pass_in_a_separate_process(scenario: str, tmp_path: Path) -> None:
    _run_scenario(scenario, tmp_path)
