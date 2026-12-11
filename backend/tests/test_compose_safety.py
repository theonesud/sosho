import shutil
import subprocess

import pytest
import yaml

from backend.tests.config_support import (
    LLAMA_HOST,
    STRATA_HOST,
    ComposeService,
    load_compose_services,
)
from backend.tests.conftest import ROOT

SOSHO_NET = "sosho-net"
LOCAL_HOST = "127.0.0.1"
DOCKER_SOCKET = "/var/run/docker.sock"


def network_names(service: ComposeService) -> set[str]:
    if service.networks is None:
        return set()
    if isinstance(service.networks, list):
        return set(service.networks)
    return set(service.networks.keys())


def step_compose_validates() -> None:
    docker = shutil.which("docker")
    if docker is None:
        pytest.fail("docker not found on PATH.")
    result = subprocess.run(  # noqa: S603
        [docker, "compose", "-p", "sosho", "config", "-q"],
        cwd=ROOT,
        capture_output=True,
        check=False,
        timeout=120,
    )
    # The output is not printed. It can hold values from .env.
    assert result.returncode == 0, f"docker compose config exited with {result.returncode}"


def step_services_are_safe() -> None:
    services = load_compose_services()
    for name, service in services.items():
        for volume in service.volumes:
            assert DOCKER_SOCKET not in volume, f"{name} mounts the Docker socket"
        for port in service.ports:
            assert port.startswith(f"{LOCAL_HOST}:"), f"{name} publishes {port} off localhost"
        assert SOSHO_NET in network_names(service), f"{name} does not join {SOSHO_NET}"


def step_only_strata_reserves_the_gpu() -> None:
    services = load_compose_services()
    assert "nvidia" in str(services[STRATA_HOST].deploy), "strata has no GPU reservation"
    assert not services[LLAMA_HOST].deploy, "llama-cpp reserves a GPU"


def step_mac_override_validates() -> None:
    docker = shutil.which("docker")
    if docker is None:
        pytest.fail("docker not found on PATH.")
    result = subprocess.run(  # noqa: S603
        [
            docker,
            "compose",
            "-p",
            "sosho",
            "-f",
            "compose.yaml",
            "-f",
            "compose.mac.yaml",
            "config",
            "-q",
        ],
        cwd=ROOT,
        capture_output=True,
        check=False,
        timeout=120,
    )
    assert result.returncode == 0, f"docker compose mac override exited with {result.returncode}"
    override = yaml.safe_load((ROOT / "compose.mac.yaml").read_text(encoding="utf-8"))
    services = override["services"]
    assert services["model-download"]["profiles"] == ["local"]
    assert services["llama-cpp"]["profiles"] == ["local"]
    assert services["strata"]["profiles"] == ["strata"]
    assert services["litellm"]["depends_on"]["llama-cpp"]["required"] is False
    assert services["litellm"]["depends_on"]["strata"]["required"] is False


def test_compose_safety_journey() -> None:
    step_compose_validates()
    step_services_are_safe()
    step_only_strata_reserves_the_gpu()
    step_mac_override_validates()
