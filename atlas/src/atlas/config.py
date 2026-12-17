import tomllib
from dataclasses import dataclass, replace
from pathlib import Path

from pydantic import BaseModel, ConfigDict


@dataclass(frozen=True)
class Config:
    api_prefix: str = "/api"
    fetch_wrappers: tuple[str, ...] = (
        "fetch",
        "request",
        "get",
        "post",
        "put",
        "patch",
        "delete",
    )
    exclude_dirs: tuple[str, ...] = (
        "node_modules",
        ".venv",
        ".git",
        "dist",
        "build",
    )
    exclude_paths: tuple[str, ...] = ()
    unit_depth: int = 3
    python_roots: tuple[str, ...] | None = None
    ts_projects: tuple[str, ...] = ()
    py_projects: tuple[str, ...] = ()
    domain_roots: tuple[str, ...] = ()
    dup_min_tokens: int = 70
    long_function_loc: int = 60
    complex_function_branches: int = 10
    deep_nesting_depth: int = 4
    many_params_count: int = 5
    large_file_loc: int = 400
    hotspot_min_score: float = 0.0
    ignore_routes: tuple[str, ...] = ()
    ruff_config: str | None = None
    openapi_app: str | None = None
    openapi_out: str | None = None


class ConfigFile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    api_prefix: str | None = None
    fetch_wrappers: tuple[str, ...] | None = None
    exclude_dirs: tuple[str, ...] | None = None
    exclude_paths: tuple[str, ...] | None = None
    unit_depth: int | None = None
    python_roots: tuple[str, ...] | None = None
    ts_projects: tuple[str, ...] | None = None
    py_projects: tuple[str, ...] | None = None
    domain_roots: tuple[str, ...] | None = None
    dup_min_tokens: int | None = None
    long_function_loc: int | None = None
    complex_function_branches: int | None = None
    deep_nesting_depth: int | None = None
    many_params_count: int | None = None
    large_file_loc: int | None = None
    hotspot_min_score: float | None = None
    ignore_routes: tuple[str, ...] | None = None
    ruff_config: str | None = None
    openapi_app: str | None = None
    openapi_out: str | None = None


def load_config(root: Path) -> Config:
    path = root / "atlas.toml"
    if not path.is_file():
        return Config()
    with path.open("rb") as handle:
        data = ConfigFile.model_validate(tomllib.load(handle))
    return replace(Config(), **data.model_dump(exclude_none=True))
