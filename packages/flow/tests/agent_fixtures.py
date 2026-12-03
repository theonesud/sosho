import json
from pathlib import Path

from pydantic import JsonValue
from sosho_flow import AgentNode, AgentSettings, ChoiceType, NamedType, NumberType, ObjectType
from sosho_flow.value_types import TextType

TEXT = TextType()
FIELDS = [
    NamedType(name="label", type=ChoiceType(options=["yes", "no"])),
    NamedType(
        name="detail",
        type=ObjectType(fields=[NamedType(name="why", type=TEXT)]),
    ),
    NamedType(name="score", type=NumberType()),
]


def agent(role: str, fields: list[NamedType], **more: object) -> AgentNode:
    settings = AgentSettings.model_validate(
        {"role": role, "user_prompt": "Say {word}", "output_fields": fields, **more}
    )
    return AgentNode(id="a", settings=settings)


def line(**event: JsonValue) -> bytes:
    return json.dumps(event).encode() + b"\n"


def assistant(text: str, **extra: JsonValue) -> dict[str, JsonValue]:
    return {"role": "assistant", "content": [{"type": "text", "text": text}], **extra}


USAGE: dict[str, JsonValue] = {
    "input": 10,
    "output": 5,
    "totalTokens": 15,
    "cost": {"total": 0.25},
}


def delta(text: str) -> bytes:
    event: dict[str, JsonValue] = {"type": "text_delta", "contentIndex": 0, "delta": text}
    return line(type="message_update", assistantMessageEvent=event)


def fake_stream(text: str) -> list[bytes]:
    final = assistant(text, usage=USAGE, stopReason="stop")
    return [
        line(type="agent_start"),
        line(type="message_start", message={"role": "assistant", "content": []}),
        delta("Hel"),
        line(
            type="tool_execution_start",
            toolCallId="c1",
            toolName="bash",
            args={"command": "ls   -la\n/tmp"},
        ),
        line(
            type="tool_execution_start",
            toolCallId="c2",
            toolName="read",
            args={"path": "/skills/web-research/SKILL.md"},
        ),
        delta("lo"),
        b"not json at all\n",
        line(type="message_end", message=final),
        line(type="agent_end", messages=[final], willRetry=False),
    ]


def write_skill(folder: Path, name: str) -> Path:
    path = folder / name
    path.mkdir(parents=True)
    (path / "SKILL.md").write_text(f"---\nname: {name}\ndescription: demo\n---\nBody\n")
    return path
