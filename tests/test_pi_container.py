import shutil
import subprocess

import pytest

pytestmark = pytest.mark.live

IMAGE = "pi-sandbox:latest"
NETWORK = "sosho-net"
DOCKER_SOCKET = "/var/run/" + "docker" + ".sock"
LITELLM_HEALTH = "http://litellm:4000/health/liveliness"


def docker_path() -> str:
    docker = shutil.which("docker")
    if docker is None:
        pytest.fail("docker not found on PATH")
    for kind, name in (("image", IMAGE), ("network", NETWORK)):
        found = subprocess.run(  # noqa: S603
            [docker, kind, "inspect", name], capture_output=True, check=False
        )
        if found.returncode != 0:
            pytest.fail(f"docker {kind} {name} not found. Run make up.")
    return docker


def run_in_image(docker: str, args: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603
        [docker, "run", "--rm", "--network", NETWORK, *args],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


def test_pi_container_journey() -> None:
    docker = docker_path()
    version = run_in_image(docker, [IMAGE, "--version"])
    assert version.returncode == 0, version.stderr
    assert version.stdout.strip()
    reach = run_in_image(
        docker,
        ["--entrypoint", "sh", IMAGE, "-c", f"curl -fsS -m 10 -o /dev/null {LITELLM_HEALTH}"],
    )
    assert reach.returncode == 0, reach.stderr
    socket = run_in_image(docker, ["--entrypoint", "sh", IMAGE, "-c", f"test -e {DOCKER_SOCKET}"])
    assert socket.returncode == 1, "the docker socket exists inside the container"
