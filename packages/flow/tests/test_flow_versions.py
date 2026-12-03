import subprocess
import sys
import tomllib
from importlib.metadata import version
from pathlib import Path

from pydantic import SecretStr
from sosho_flow.api.launch import API_QUEUES
from sosho_flow.config import HOST_QUEUE, TICK_QUEUE, Settings, package_version
from sosho_flow.host_settings import HostSettings
from sosho_flow.lifecycle import dbos_config, version_problem

PYPROJECT = Path(__file__).resolve().parents[1] / "pyproject.toml"
WORKER_CHECK = (
    "import sys, sosho_flow.worker, sosho_flow.lifecycle;"
    "assert 'sosho_flow.ticker' not in sys.modules, 'worker imports the tick workflow'"
)


def test_both_processes_use_the_package_version() -> None:
    declared = tomllib.loads(PYPROJECT.read_text())["project"]["version"]
    api = Settings(api_token=SecretStr("x" * 16))
    host = HostSettings()
    assert package_version() == version("sosho-flow") == declared
    assert api.app_version == host.app_version == declared
    assert dbos_config(host).get("application_version") == declared


def test_version_problem_names_both_versions() -> None:
    assert version_problem("1", "1") is None
    assert version_problem("1", None) is None
    text = version_problem("1", "2")
    assert text is not None
    assert "app_version=1" in text
    assert "app_version=2" in text


def test_worker_does_not_register_or_listen_to_the_schedule_tick() -> None:
    command = [sys.executable, "-c", WORKER_CHECK]
    done = subprocess.run(command, check=False, capture_output=True, text=True)  # noqa: S603
    assert done.returncode == 0, done.stderr
    assert API_QUEUES == [TICK_QUEUE]
    assert TICK_QUEUE != HOST_QUEUE
