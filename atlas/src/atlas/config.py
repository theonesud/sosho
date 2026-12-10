import tomllib
from dataclasses import dataclass, replace
from pathlib import Path

from pydantic import BaseModel, ConfigDict


@dataclass(frozen=True)
class Config:
    api_prefix: str = "/api"
    fetch_wrappers: tuple[str, ...] = ("fetch", "apiUrl")
    exclude_dirs: tuple[str, ...] = (
        "atlas",
        ".agents",
        "node_modules",
        ".venv",
        ".git",
        "dist",
        "build",
    )


class ConfigFile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    api_prefix: str | None = None
    fetch_wrappers: tuple[str, ...] | None = None
    exclude_dirs: tuple[str, ...] | None = None


def load_config(root: Path) -> Config:
    path = root / "atlas.toml"
    if not path.is_file():
        return Config()
    with path.open("rb") as handle:
        data = ConfigFile.model_validate(tomllib.load(handle))
    return replace(Config(), **data.model_dump(exclude_none=True))
