from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict

DIRECT_ROLES = {"decision", "embed"}


class Role(BaseModel):
    name: str
    label: str
    node: bool
    description: str
    backend: str
    context_window: int | None
    reasoning: bool
    concurrency: int
    direct: bool


class _RoleEntry(BaseModel):
    model_config = ConfigDict(extra="ignore")

    label: str = ""
    node: bool = True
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
