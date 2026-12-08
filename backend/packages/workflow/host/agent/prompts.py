import json
import re

from pydantic import JsonValue

from backend.packages.workflow.domain.derive import placeholder_names
from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.domain.nodes import AgentNode
from backend.packages.workflow.domain.template import render_text, value_text
from backend.packages.workflow.domain.types import NamedType, ObjectType
from backend.packages.workflow.domain.values import to_json_schema

FENCE = re.compile(r"^```[a-zA-Z]*\s*(.*?)\s*```$", re.DOTALL)
SCHEMA_NAME = "outputs"


def _referenced(node: AgentNode) -> set[str]:
    texts = [node.settings.system_prompt, node.settings.user_prompt]
    texts += [value for value in node.fixed.values() if isinstance(value, str)]
    return {name for text in texts for name in placeholder_names(text)}


def _unreferenced_block(node: AgentNode, inputs: dict[str, JsonValue]) -> str:
    referenced = _referenced(node)
    blocks = [
        f"{port.name}\n{value_text(inputs[port.name])}"
        for port in node.inputs
        if port.name not in referenced and port.name in inputs
    ]
    return "\n\n".join(blocks)


def render_prompts(node: AgentNode, inputs: dict[str, JsonValue]) -> tuple[str, str]:
    system = render_text(node.settings.system_prompt, inputs).strip()
    user = render_text(node.settings.user_prompt, inputs).strip()
    if not user:
        raise NodeError("The user prompt is empty.")
    extra = _unreferenced_block(node, inputs)
    return system, f"{user}\n\n{extra}" if extra else user


def output_schema(fields: list[NamedType]) -> dict[str, JsonValue]:
    return to_json_schema(ObjectType(fields=fields))


def response_format(fields: list[NamedType]) -> dict[str, JsonValue]:
    return {
        "type": "json_schema",
        "json_schema": {"name": SCHEMA_NAME, "strict": True, "schema": output_schema(fields)},
    }


def parse_outputs(text: str, fields: list[NamedType], name: str) -> dict[str, JsonValue]:
    if not fields:
        return {name: text.strip()}
    stripped = text.strip()
    fenced = FENCE.match(stripped)
    try:
        parsed: JsonValue = json.loads(fenced.group(1) if fenced else stripped)
    except json.JSONDecodeError as error:
        raise NodeError(f"The model output is not JSON: {error}") from error
    if not isinstance(parsed, dict):
        raise NodeError("The model output is JSON but not an object.")
    return parsed
