import shutil
import uuid
from collections.abc import Generator
from contextlib import contextmanager

import httpx
import pytest

from stack_support import container_env, require_service

API_URL = "http://127.0.0.1:3001"
LITELLM_URL = "http://127.0.0.1:4000"
POSTGRES_HOST = "127.0.0.1"
POSTGRES_PORT = 5432
POSTGRES_CONTAINER = "sosho-postgres-1"
RUN_SECONDS = 420
REQUEST_SECONDS = 30.0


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
    require_service("flow-api", f"{API_URL}/health")
    token = container_env("flow-api", "SOSHO_ENGINE_API_TOKEN")
    headers = {"Authorization": f"Bearer {token}"}
    with httpx.Client(base_url=API_URL, headers=headers, timeout=REQUEST_SECONDS) as client:
        yield client
