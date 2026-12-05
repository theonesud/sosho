from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError


class Skill(BaseModel):
    name: str
    description: str


class Prompt(BaseModel):
    name: str
    text: str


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
