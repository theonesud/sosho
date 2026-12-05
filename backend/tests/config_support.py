import configparser
import re
from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, TypeAdapter

from backend.tests.conftest import ROOT

STRATA_HOST = "strata"
LLAMA_HOST = "llama-cpp"
FALLBACK_LIST: TypeAdapter[list[dict[str, list[str]]]] = TypeAdapter(list[dict[str, list[str]]])
CFG = ConfigDict(extra="ignore", frozen=True, protected_namespaces=())


class ComposeInclude(BaseModel):
    model_config = CFG
    path: str


class ComposeService(BaseModel):
    model_config = CFG
    image: str | None = None
    build: object | None = None
    networks: list[str] | dict[str, object] | None = None
    ports: list[str] = []
    volumes: list[str] = []
    command: list[str] | str = []
    deploy: dict[str, object] = {}


class ComposeFile(BaseModel):
    model_config = CFG
    include: list[ComposeInclude] = []
    services: dict[str, ComposeService] = {}


class LiteLLMParams(BaseModel):
    model_config = CFG
    model: str
    api_base: str


class ModelEntry(BaseModel):
    model_config = CFG
    model_name: str
    litellm_params: LiteLLMParams


class LiteLLMConfig(BaseModel):
    model_config = CFG
    model_list: list[ModelEntry]
    router_settings: dict[str, object] = {}
    litellm_settings: dict[str, object] = {}


def read_compose(path: Path) -> ComposeFile:
    data: object = yaml.safe_load(path.read_text(encoding="utf-8"))
    return ComposeFile.model_validate(data)


def load_compose_services() -> dict[str, ComposeService]:
    root = read_compose(ROOT / "compose.yaml")
    services = dict(root.services)
    for include in root.include:
        services.update(read_compose(ROOT / include.path).services)
    return services


def llama_ini_text() -> str:
    return (ROOT / "docker" / "llama-models.ini").read_text(encoding="utf-8")


def llama_section_headers() -> list[str]:
    return re.findall(r"^\[([^\]]+)\]\s*$", llama_ini_text(), flags=re.MULTILINE)


def read_llama_ini() -> configparser.ConfigParser:
    parser = configparser.ConfigParser(interpolation=None)
    parser.read_string("[_preamble]\n" + llama_ini_text())
    parser.remove_section("_preamble")
    return parser


def read_litellm() -> LiteLLMConfig:
    data: object = yaml.safe_load((ROOT / "docker" / "litellm.yaml").read_text(encoding="utf-8"))
    return LiteLLMConfig.model_validate(data)


def strata_command() -> list[str]:
    command = load_compose_services()[STRATA_HOST].command
    assert isinstance(command, list), "strata command is not a list"
    return command
