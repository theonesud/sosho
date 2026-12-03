import json
import re

from pydantic import JsonValue

from sosho_flow.errors import NodeError
from sosho_flow.model import AgentNode
from sosho_flow.render import render_text
from sosho_flow.value_types import NamedType, ObjectType
from sosho_flow.values import to_json_schema

ANSWER = "answer"
FENCE = re.compile(r"^```[a-zA-Z]*\s*(.*?)\s*```$", re.DOTALL)
SCHEMA_NAME = "outputs"


def render_prompts(node: AgentNode, inputs: dict[str, JsonValue]) -> tuple[str, str]:
    system = render_text(node.settings.system_prompt, inputs).strip()
    user = render_text(node.settings.user_prompt, inputs).strip()
    if not user:
        raise NodeError("The user prompt is empty.")
    return system, user


def output_schema(fields: list[NamedType]) -> dict[str, JsonValue]:
    return to_json_schema(ObjectType(fields=fields))


def response_format(fields: list[NamedType]) -> dict[str, JsonValue]:
    return {
        "type": "json_schema",
        "json_schema": {"name": SCHEMA_NAME, "strict": True, "schema": output_schema(fields)},
    }


def parse_outputs(text: str, fields: list[NamedType]) -> dict[str, JsonValue]:
    if not fields:
        return {ANSWER: text.strip()}
    stripped = text.strip()
    fenced = FENCE.match(stripped)
    try:
        parsed: JsonValue = json.loads(fenced.group(1) if fenced else stripped)
    except json.JSONDecodeError as error:
        raise NodeError(f"The model output is not JSON: {error}") from error
    if not isinstance(parsed, dict):
        raise NodeError("The model output is JSON but not an object.")
    return parsed
