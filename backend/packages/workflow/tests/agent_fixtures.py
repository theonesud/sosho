from pathlib import Path

from backend.packages.workflow.domain.nodes import AgentNode, AgentSettings
from backend.packages.workflow.domain.types import (
    ChoiceType,
    NamedType,
    NumberType,
    ObjectType,
    TextType,
)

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


def write_skill(folder: Path, name: str) -> Path:
    path = folder / name
    path.mkdir(parents=True)
    (path / "SKILL.md").write_text(f"---\nname: {name}\ndescription: demo\n---\nBody\n")
    return path
