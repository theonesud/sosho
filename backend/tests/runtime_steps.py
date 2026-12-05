import subprocess
import sys
import tomllib
from pathlib import Path

from backend.common.paths import REPO_ROOT, package_version
from backend.packages.workflow.engine.routing import HOST_QUEUE, TICK_QUEUE
from backend.packages.workflow.host.settings import HostSettings
from backend.runtime.dbos_boot import dbos_config
from backend.runtime.startup import API_QUEUES
from backend.runtime.worker import version_problem
from backend.tests.shell_support import workflow_settings

PYPROJECT = Path(__file__).resolve().parents[1] / "pyproject.toml"
WORKER_CHECK = (
    "import sys, backend.runtime.worker, backend.runtime.dbos_boot;"
    "assert 'backend.packages.workflow.engine.tick' not in sys.modules,"
    " 'worker imports the tick workflow'"
)
API_CHECK = (
    "import sys, backend.runtime.api, backend.runtime.startup, backend.routes.workflow;"
    "found = [m for m in sys.modules if m.startswith('backend.packages.workflow.host')];"
    "assert not found, found"
)


def step_both_processes_use_the_package_version() -> None:
    declared = tomllib.loads(PYPROJECT.read_text())["project"]["version"]
    api = workflow_settings("x" * 16)
    host = HostSettings()
    assert package_version() == declared
    assert api.app_version == host.app_version == declared
    assert dbos_config(host).get("application_version") == declared


def step_version_problem_names_both_versions() -> None:
    assert version_problem("1", "1") is None
    assert version_problem("1", None) is None
    text = version_problem("1", "2")
    assert text is not None
    assert "app_version=1" in text
    assert "app_version=2" in text


def step_worker_does_not_register_or_listen_to_the_schedule_tick() -> None:
    command = [sys.executable, "-c", WORKER_CHECK]
    done = subprocess.run(  # noqa: S603
        command, check=False, capture_output=True, text=True, cwd=REPO_ROOT
    )
    assert done.returncode == 0, done.stderr
    assert API_QUEUES == [TICK_QUEUE]
    assert TICK_QUEUE != HOST_QUEUE


def step_api_process_does_not_import_the_host_package() -> None:
    command = [sys.executable, "-c", API_CHECK]
    done = subprocess.run(  # noqa: S603
        command, check=False, capture_output=True, text=True, cwd=REPO_ROOT
    )
    assert done.returncode == 0, done.stderr
