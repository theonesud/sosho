import json
from dataclasses import dataclass

import httpx
from pydantic import BaseModel, ConfigDict, JsonValue, ValidationError

from backend.database.workflow.records import Usage
from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.host.settings import HostSettings

COST_HEADER = "x-litellm-response-cost"
ERROR_CHARS = 300


class _Wire(BaseModel):
    model_config = ConfigDict(extra="ignore")


class _Message(_Wire):
    content: str | None = None


class _Choice(_Wire):
    message: _Message


class _Usage(_Wire):
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0


class _Completion(_Wire):
    choices: list[_Choice]
    usage: _Usage | None = None


@dataclass(frozen=True)
class DirectResult:
    text: str
    usage: Usage | None


@dataclass(frozen=True)
class DirectRequest:
    role: str
    system: str
    user: str
    response_format: dict[str, JsonValue]


def request_body(request: DirectRequest) -> dict[str, JsonValue]:
    messages: list[JsonValue] = []
    if request.system:
        messages.append({"role": "system", "content": request.system})
    messages.append({"role": "user", "content": request.user})
    return {
        "model": request.role,
        "messages": messages,
        "response_format": request.response_format,
    }


def read_cost(headers: httpx.Headers) -> float | None:
    try:
        return float(headers[COST_HEADER])
    except (KeyError, ValueError):
        return None


def read_completion(body: bytes, cost: float | None) -> DirectResult:
    try:
        completion = _Completion.model_validate_json(body)
    except ValidationError as error:
        raise NodeError(f"LiteLLM sent a reply in an unknown shape: {error}") from error
    if not completion.choices or completion.choices[0].message.content is None:
        raise NodeError("LiteLLM sent no message text.")
    usage = None
    if completion.usage is not None:
        counted = completion.usage
        total = counted.total_tokens or counted.prompt_tokens + counted.completion_tokens
        usage = Usage(
            input_tokens=counted.prompt_tokens,
            output_tokens=counted.completion_tokens,
            total_tokens=total,
            cost=cost,
        )
    return DirectResult(completion.choices[0].message.content, usage)


async def call_litellm(
    settings: HostSettings,
    request: DirectRequest,
    client: httpx.AsyncClient | None = None,
) -> DirectResult:
    if settings.litellm_api_key is None:
        raise NodeError("LITELLM_MASTER_KEY is not set for the workflow worker.")
    headers = {"Authorization": f"Bearer {settings.litellm_api_key.get_secret_value()}"}
    body = json.dumps(request_body(request))
    owned = client or httpx.AsyncClient(timeout=settings.direct_timeout_seconds)
    try:
        response = await owned.post(
            f"{settings.litellm_base_url}/chat/completions",
            content=body,
            headers={**headers, "Content-Type": "application/json"},
        )
    except httpx.HTTPError as error:
        raise NodeError(f"The call to LiteLLM failed: {type(error).__name__}: {error}") from error
    finally:
        if client is None:
            await owned.aclose()
    if response.status_code != 200:
        detail = response.text[:ERROR_CHARS]
        raise NodeError(f"LiteLLM answered {response.status_code}: {detail}")
    return read_completion(response.content, read_cost(response.headers))
