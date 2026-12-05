import shutil
import subprocess

import httpx
import pytest


def require_service(name: str, url: str) -> None:
    try:
        httpx.get(url, timeout=3.0)
    except httpx.HTTPError as exc:
        pytest.fail(f"{name} not running at {url}: {exc}. Run make up RELOAD=1.")


def container_env(container: str, name: str) -> str:
    docker = shutil.which("docker")
    if docker is None:
        pytest.fail("docker not found on PATH")
    result = subprocess.run(  # noqa: S603
        [docker, "exec", container, "printenv", name],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0 or not result.stdout.strip():
        pytest.fail(f"{name} is not set in container {container}: {result.stderr.strip()}")
    return result.stdout.strip()
