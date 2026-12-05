import shutil
import subprocess
from pathlib import Path

import httpx
import pytest
from pydantic import BaseModel

from backend.stack_support import require_service
from backend.tests.config_support import (
    STRATA_HOST,
    load_compose_services,
    read_litellm,
    read_llama_ini,
    strata_command,
)
from backend.tests.conftest import LITELLM_URL, PHOENIX_URL, ROOT

pytestmark = pytest.mark.live

HEALTH_TIMEOUT = 10.0
MODEL_TIMEOUT = 300.0
STRATA_ALIAS = "Qwen3.6-35B-A3B"
ROLE_COUNT = 7


class ModelEntry(BaseModel):
    id: str


class ModelList(BaseModel):
    data: list[ModelEntry]


class ChatMessage(BaseModel):
    content: str | None = None
    reasoning_content: str | None = None


class ChatChoice(BaseModel):
    message: ChatMessage


class ChatResponse(BaseModel):
    choices: list[ChatChoice]


class EmbeddingItem(BaseModel):
    embedding: list[float]


class EmbeddingResponse(BaseModel):
    data: list[EmbeddingItem]


def container_get(container: str, path: str) -> tuple[int, str]:
    docker = shutil.which("docker")
    if docker is None:
        pytest.fail("docker not found on PATH")
    command = [docker, "exec", container, "curl", "-s", "-m", str(int(HEALTH_TIMEOUT))]
    command += ["-w", "\n%{http_code}", f"http://127.0.0.1:8080{path}"]
    result = subprocess.run(command, capture_output=True, text=True, check=False)  # noqa: S603
    text, _, code = result.stdout.rpartition("\n")
    if not code.isdigit() or int(code) == 0:
        pytest.fail(f"{container} not reachable through docker exec: {result.stderr.strip()}")
    return int(code), text


def container_to_host(path: str) -> Path:
    assert path.startswith("/models/"), f"path is not under /models: {path}"
    return ROOT / "models" / path.removeprefix("/models/")


def auth(key: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {key}"}


def step_model_files_exist() -> None:
    assert (ROOT / "models").is_dir(), "models/ is missing. The download services create it."
    parser = read_llama_ini()
    missing: list[str] = []
    for section in parser.sections():
        for key in ("model", "mmproj"):
            if parser.has_option(section, key):
                host_path = container_to_host(parser.get(section, key))
                if not host_path.is_file():
                    missing.append(str(host_path))
    command = strata_command()
    strata_file = command[command.index("--model") + 1]
    volume = next(v for v in load_compose_services()[STRATA_HOST].volumes if ":/models:ro" in v)
    strata_path = ROOT / volume.split(":", 1)[0] / strata_file.removeprefix("/models/")
    if not strata_path.is_file():
        missing.append(str(strata_path))
    assert not missing, "missing model files: " + ", ".join(missing)


def step_litellm_gateway(key: str) -> None:
    require_service("litellm", LITELLM_URL)
    with httpx.Client(timeout=HEALTH_TIMEOUT) as client:
        live = client.get(f"{LITELLM_URL}/health/liveliness")
        assert live.status_code == 200, live.text
        anonymous = client.get(f"{LITELLM_URL}/v1/models")
        assert anonymous.status_code in (401, 403), f"unexpected status {anonymous.status_code}"
        listing = client.get(f"{LITELLM_URL}/v1/models", headers=auth(key))
    assert listing.status_code == 200, listing.text
    expected = {entry.model_name for entry in read_litellm().model_list}
    assert len(expected) == ROLE_COUNT, f"expected {ROLE_COUNT} roles, found {len(expected)}"
    listed = {entry.id for entry in ModelList.model_validate(listing.json()).data}
    assert listed == expected, (
        f"missing: {sorted(expected - listed)}, extra: {sorted(listed - expected)}"
    )


def step_local_roles_answer(key: str) -> None:
    with httpx.Client(timeout=MODEL_TIMEOUT) as client:
        for role in ("decision", "local-uncensored"):
            body = {
                "model": role,
                "messages": [{"role": "user", "content": "Reply with one word: sky color?"}],
                "max_tokens": 256,
            }
            resp = client.post(f"{LITELLM_URL}/v1/chat/completions", json=body, headers=auth(key))
            assert resp.status_code == 200, f"role {role}: {resp.text}"
            choices = ChatResponse.model_validate(resp.json()).choices
            assert choices, f"role {role}: no choices"
            message = choices[0].message
            text = (message.content or "") + (message.reasoning_content or "")
            assert text.strip(), f"role {role}: empty answer"
        embed = {"model": "embed", "input": "Sosho integration test."}
        resp = client.post(f"{LITELLM_URL}/v1/embeddings", json=embed, headers=auth(key))
    assert resp.status_code == 200, resp.text
    assert EmbeddingResponse.model_validate(resp.json()).data[0].embedding, "empty vector"


def step_backends_report_healthy() -> None:
    status, text = container_get("llama-cpp", "/health")
    assert status == 200, text
    status, text = container_get("llama-cpp", "/v1/models")
    assert status == 200, text
    listed = {entry.id for entry in ModelList.model_validate_json(text).data}
    expected = set(read_llama_ini().sections())
    assert expected <= listed, f"missing from /v1/models: {sorted(expected - listed)}"
    assert STRATA_ALIAS not in listed, "llama-cpp still lists the GPU model"
    status, text = container_get("strata", "/health")
    assert status == 200, text
    status, text = container_get("strata", "/v1/models")
    assert status == 200, text
    strata_listed = {entry.id for entry in ModelList.model_validate_json(text).data}
    assert strata_listed == {STRATA_ALIAS}, f"unexpected model ids: {sorted(strata_listed)}"
    require_service("phoenix", PHOENIX_URL)
    phoenix = httpx.get(f"{PHOENIX_URL}/healthz", timeout=HEALTH_TIMEOUT)
    assert phoenix.status_code == 200, f"phoenix health returned {phoenix.status_code}"


def test_stack_health_and_local_roles_journey(litellm_key: str) -> None:
    step_model_files_exist()
    step_litellm_gateway(litellm_key)
    step_local_roles_answer(litellm_key)
    step_backends_report_healthy()
