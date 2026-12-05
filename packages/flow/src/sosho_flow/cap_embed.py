import json

import httpx
from pydantic import BaseModel, ConfigDict, JsonValue, ValidationError

from sosho_flow import node_context
from sosho_flow.errors import NodeError
from sosho_flow.function_item import HostItem, host_for, port
from sosho_flow.host_settings import HostSettings
from sosho_flow.records import Usage
from sosho_flow.settings import Port
from sosho_flow.value_types import ListType, NumberType, TextType

EMBED_ROLE = "embed"
ERROR_CHARS = 300


class EmbedSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")


class _Wire(BaseModel):
    model_config = ConfigDict(extra="ignore")


class _Row(_Wire):
    embedding: list[float]


class _Usage(_Wire):
    prompt_tokens: int = 0
    total_tokens: int = 0


class _Reply(_Wire):
    data: list[_Row]
    usage: _Usage | None = None


def read_embedding(body: bytes) -> tuple[list[float], Usage | None]:
    try:
        reply = _Reply.model_validate_json(body)
    except ValidationError as error:
        raise NodeError(f"LiteLLM sent an embedding in an unknown shape: {error}") from error
    if not reply.data or not reply.data[0].embedding:
        raise NodeError("LiteLLM sent no embedding vector.")
    counted = reply.usage
    usage = None
    if counted is not None:
        usage = Usage(
            input_tokens=counted.prompt_tokens,
            total_tokens=counted.total_tokens or counted.prompt_tokens,
        )
    return reply.data[0].embedding, usage


async def call_embed(
    settings: HostSettings, text: str, client: httpx.AsyncClient | None = None
) -> tuple[list[float], Usage | None]:
    if settings.litellm_api_key is None:
        raise NodeError("LITELLM_MASTER_KEY is not set for the flow worker.")
    headers = {
        "Authorization": f"Bearer {settings.litellm_api_key.get_secret_value()}",
        "Content-Type": "application/json",
    }
    body = json.dumps({"model": EMBED_ROLE, "input": text})
    owned = client or httpx.AsyncClient(timeout=settings.direct_timeout_seconds)
    try:
        response = await owned.post(
            f"{settings.litellm_base_url}/embeddings", content=body, headers=headers
        )
    except httpx.HTTPError as error:
        raise NodeError(f"The call to LiteLLM failed: {type(error).__name__}: {error}") from error
    finally:
        if client is None:
            await owned.aclose()
    if response.status_code != 200:
        raise NodeError(f"LiteLLM answered {response.status_code}: {response.text[:ERROR_CHARS]}")
    return read_embedding(response.content)


class Embed(HostItem[EmbedSettings]):
    settings_model = EmbedSettings

    def ports(self, settings: EmbedSettings) -> tuple[list[Port], list[Port]]:
        del settings
        return [port("text", TextType())], [port("vector", ListType(item=NumberType()))]

    async def call(
        self, settings: EmbedSettings, inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        del settings
        text = str(inputs["text"])
        if not text.strip():
            raise NodeError("Input text: the text is empty.")
        host = host_for("embed")
        async with host.gate.hold(EMBED_ROLE):
            vector, usage = await call_embed(host.settings, text)
        context = node_context.current()
        if context is not None:
            context.usage = usage
        return {"vector": list(vector)}
