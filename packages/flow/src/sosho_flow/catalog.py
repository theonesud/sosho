from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field, JsonValue, TypeAdapter, ValidationError

from sosho_flow.capabilities import CAPABILITIES
from sosho_flow.code_items import VersionSettings, library_item
from sosho_flow.code_parse import parse_code
from sosho_flow.functions import LIBRARY, ConvertSettings, JoinListSettings, MakeListSettings
from sosho_flow.library_store import CodeRecord
from sosho_flow.settings import Port

SETTINGS_MODELS: dict[str, type[BaseModel]] = {
    "make_list": MakeListSettings,
    "convert_type": ConvertSettings,
    "join_list": JoinListSettings,
    **{item_id: found.settings_model for item_id, found in CAPABILITIES.items()},
}
EXAMPLES: dict[str, dict[str, JsonValue]] = {
    "make_list": {"item_type": {"kind": "text"}, "count": 2},
    "convert_type": {"source": "number", "target": "text"},
    "join_list": {"separator": "\n"},
    **{item_id: found.example for item_id, found in CAPABILITIES.items()},
}
DESCRIPTIONS = {
    "make_list": "Make one list from a fixed number of input values of one type.",
    "convert_type": "Convert one value to text or to a number.",
    "join_list": "Join a list of text into one text with a separator.",
    **{item_id: found.description for item_id, found in CAPABILITIES.items()},
}


class LibraryItem(BaseModel):
    id: str
    description: str
    settings_schema: dict[str, JsonValue]
    example_settings: dict[str, JsonValue]
    example_inputs: list[Port]
    example_outputs: list[Port]


class Role(BaseModel):
    name: str
    description: str
    backend: str
    context_window: int | None
    reasoning: bool
    concurrency: int
    direct: bool


class Skill(BaseModel):
    name: str
    description: str


class Prompt(BaseModel):
    name: str
    text: str


class ToolInfo(BaseModel):
    name: str
    description: str


DIRECT_ROLES = {"decision", "embed"}


def library_items() -> list[LibraryItem]:
    items: list[LibraryItem] = []
    for item_id, item in LIBRARY.items():
        example = EXAMPLES[item_id]
        signature = item.signature(example)
        items.append(
            LibraryItem(
                id=item_id,
                description=DESCRIPTIONS[item_id],
                settings_schema=SETTINGS_MODELS[item_id].model_json_schema(),
                example_settings=example,
                example_inputs=signature.inputs,
                example_outputs=signature.outputs,
            )
        )
    return items


def custom_items(records: list[CodeRecord]) -> list[LibraryItem]:
    items: list[LibraryItem] = []
    for record in records:
        parsed = parse_code(record.code)
        items.append(
            LibraryItem(
                id=library_item(record.item_id),
                description=record.description or record.name,
                settings_schema=VersionSettings.model_json_schema(),
                example_settings={"version": record.version},
                example_inputs=parsed.inputs,
                example_outputs=parsed.outputs,
            )
        )
    return items


class _RoleEntry(BaseModel):
    model_config = ConfigDict(extra="ignore")

    description: str = ""
    backend: str = ""
    context_window: int | None = None
    reasoning: bool = False
    concurrency: int = 1


class _ModelsFile(BaseModel):
    model_config = ConfigDict(extra="ignore")

    roles: dict[str, _RoleEntry]


def read_roles(models_file: Path) -> list[Role]:
    parsed = _ModelsFile.model_validate(yaml.safe_load(models_file.read_text(encoding="utf-8")))
    return [
        Role(name=name, direct=name in DIRECT_ROLES, **entry.model_dump())
        for name, entry in parsed.roles.items()
    ]


class _SkillHead(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str
    description: str = Field(default="")


def _skill(path: Path) -> Skill | None:
    parts = path.read_text(encoding="utf-8").split("---", 2)
    if len(parts) < 3 or parts[0].strip():
        return None
    try:
        head = _SkillHead.model_validate(yaml.safe_load(parts[1]))
    except (ValidationError, yaml.YAMLError):
        return None
    return Skill(name=head.name, description=" ".join(head.description.split()))


def read_skills(skills_dir: Path) -> list[Skill]:
    found = (_skill(path) for path in sorted(skills_dir.glob("*/SKILL.md")))
    return [skill for skill in found if skill is not None]


def read_prompts(prompts_dir: Path) -> list[Prompt]:
    return [
        Prompt(name=path.stem, text=path.read_text(encoding="utf-8").strip())
        for path in sorted(prompts_dir.glob("*.md"))
    ]


TOOLS_ENTRY = "tools"
TOOLS = TypeAdapter(list[ToolInfo])


def parse_tools(text: str | None) -> list[ToolInfo]:
    return TOOLS.validate_json(text) if text else []
