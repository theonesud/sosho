from pathlib import Path

import pytest

from stack_support import container_env

ROOT = Path(__file__).resolve().parent.parent

LITELLM_URL = "http://127.0.0.1:4000"
PHOENIX_URL = "http://127.0.0.1:6006"


@pytest.fixture(scope="session")
def litellm_key() -> str:
    return container_env("litellm", "LITELLM_MASTER_KEY")
