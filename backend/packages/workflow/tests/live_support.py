import shutil
import socket
import subprocess
import time
import uuid
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

import httpx
import pytest

from backend.stack_support import container_env, require_service

API_URL = "http://127.0.0.1:3001"
LITELLM_URL = "http://127.0.0.1:4000"
POSTGRES_HOST = "127.0.0.1"
POSTGRES_PORT = 5432
POSTGRES_CONTAINER = "sosho-postgres-1"
RUN_SECONDS = 420
REQUEST_SECONDS = 30.0
DOKOBOT_BRIDGES = Path.home() / ".dokobot" / "bridges"
CHROME_COMMAND = "google-chrome-stable"
BRIDGE_WAIT_SECONDS = 60.0


def litellm_key() -> str:
    require_service("litellm", f"{LITELLM_URL}/health/liveliness")
    return container_env("litellm", "LITELLM_MASTER_KEY")


def new_prefix() -> str:
    return f"lv{uuid.uuid4().hex[:8]}"


def require_tool(name: str) -> str:
    found = shutil.which(name)
    if found is None:
        pytest.fail(f"{name} is not installed on PATH.")
    return found


@contextmanager
def api_client() -> Generator[httpx.Client]:
    require_service("workflow-api", f"{API_URL}/health")
    token = container_env("workflow-api", "SOSHO_ENGINE_API_TOKEN")
    headers = {"Authorization": f"Bearer {token}"}
    with httpx.Client(base_url=API_URL, headers=headers, timeout=REQUEST_SECONDS) as client:
        yield client


def bridge_answers() -> bool:
    for sock_path in DOKOBOT_BRIDGES.glob("*.sock"):
        with socket.socket(socket.AF_UNIX) as sock:
            sock.settimeout(2.0)
            try:
                sock.connect(str(sock_path))
            except OSError:
                continue
            return True
    return False


def require_dokobot_bridge() -> None:
    if bridge_answers():
        return
    running = subprocess.run(  # noqa: S603
        [require_tool("pgrep"), "-x", "chrome"], capture_output=True, check=False
    )
    if running.returncode != 0:
        subprocess.Popen(  # noqa: S603
            [require_tool(CHROME_COMMAND)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
    deadline = time.monotonic() + BRIDGE_WAIT_SECONDS
    while time.monotonic() < deadline:
        if bridge_answers():
            return
        time.sleep(1.0)
    pytest.fail(
        f"The Dokobot local bridge did not answer in {BRIDGE_WAIT_SECONDS:.0f} seconds. "
        f"Check that Chrome runs with the Dokobot extension. {DOKOBOT_BRIDGES} has no live socket."
    )
