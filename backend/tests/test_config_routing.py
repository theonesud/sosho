import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

import yaml
from pydantic import BaseModel, ConfigDict, Field

from backend.tests.config_support import (
    FALLBACK_LIST,
    LLAMA_HOST,
    STRATA_HOST,
    LiteLLMConfig,
    llama_section_headers,
    read_litellm,
    read_llama_ini,
    strata_command,
)
from backend.tests.conftest import ROOT

LLAMA_PORT = 8080
STRATA_ROLE = "local-uncensored"
LLAMA_ROLES = {"decision", "embed"}
LOCAL_ROLES = {"decision", "embed", "local-uncensored"}
EXPECTED_ROLES = {
    "main",
    "subagent",
    "subagent-code",
    "decision",
    "embed",
    "local-uncensored",
    "cloud-uncensored",
}
ALLOWED_FALLBACKS = {("main", "subagent")}
MCP_FILES = (".mcp.json", ".pi/mcp.json", ".agents/mcp_config.json")
PLAYWRIGHT_VECTOR = ["npx", "-y", "@playwright/mcp@0.0.86", "--headless"]
STRATA_FLAGS = {
    "--temp": "0.6",
    "--top-p": "0.95",
    "--top-k": "20",
    "--min-p": "0",
    "--presence-penalty": "0",
    "--repeat-penalty": "1",
    "--auto-unload": "900",
    "--kv": "q8",
    "--ctx": "65536",
}
SKIP_PREFIXES = ("models/",)
SKIP_NAMES = ("pnpm-lock.yaml", "uv.lock")
CLOUD_HOST = re.compile(r"api\.(?:deepinfra|refuseless)\.com")
LLAMA_URL = re.compile(r"[A-Za-z0-9.-]+:8080\b")
CLOUD_ALLOWED = {"docker/litellm.yaml", "models.yaml"}
CAMPAIGN = (
    ".agents/skills/local-inference-tuning/campaigns/"
    "qwen36-35b-a3b-heretic-q4km__rustingstrata__beast"
)
LLAMA_ALLOWED = {
    "models.yaml",
    f"{CAMPAIGN}/PLAN.md",
    f"{CAMPAIGN}/step-gates.sh",
    ".agents/skills/local-inference-tuning/scripts/run.py",
    "compose.yaml",
    "docker/litellm.yaml",
    "packages/yue2/README.md",
    "packages/yue2/gateway/app.py",
    "backend/tests/test_stack_health.py",
}
PENDING = {
    ".pi/models.json": ".pi/models.next.json",
    ".pi/model-roles.json": ".pi/model-roles.next.json",
}
CFG = ConfigDict(extra="ignore", frozen=True)


class PiModels(BaseModel):
    model_config = CFG
    providers: dict[str, object]


class PiRole(BaseModel):
    model_config = CFG
    provider: str


class PiRoles(BaseModel):
    model_config = CFG
    roles: dict[str, PiRole]


class PiSettings(BaseModel):
    model_config = CFG
    defaultProvider: str  # noqa: N815


class OpenCodeServer(BaseModel):
    model_config = CFG
    command: list[str]


class OpenCodeFile(BaseModel):
    model_config = CFG
    provider: dict[str, object]
    model: str
    mcp: dict[str, OpenCodeServer]


class StdioServer(BaseModel):
    model_config = CFG
    command: str
    args: list[str] = []


class McpServersFile(BaseModel):
    model_config = CFG
    servers: dict[str, StdioServer] = Field(alias="mcpServers")


def repo_text_files() -> dict[str, str]:
    listing = subprocess.run(
        ["git", "ls-files", "-co", "--exclude-standard", "-z"],  # noqa: S607
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    files: dict[str, str] = {}
    for name in listing.split("\0"):
        if not name or name.startswith(SKIP_PREFIXES) or Path(name).name in SKIP_NAMES:
            continue
        path = ROOT / name
        if not path.is_file():
            continue
        try:
            files[name] = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
    return files


def offenders(pattern: re.Pattern[str], allowed: set[str]) -> list[str]:
    found: list[str] = []
    for name, text in repo_text_files().items():
        pending = PENDING.get(name)
        if name in allowed or (pending and (ROOT / pending).is_file()):
            continue
        if pattern.search(text):
            found.append(name)
    return found


def fallback_pairs(config: LiteLLMConfig) -> set[tuple[str, str]]:
    pairs: set[tuple[str, str]] = set()
    for settings in (config.router_settings, config.litellm_settings):
        for key, value in settings.items():
            if "fallback" not in key:
                continue
            for entry in FALLBACK_LIST.validate_python(value):
                for source, targets in entry.items():
                    pairs.update((source, target) for target in targets)
    return pairs


def read_all_mcp() -> dict[str, dict[str, list[str]]]:
    result: dict[str, dict[str, list[str]]] = {}
    for relative in MCP_FILES:
        parsed = McpServersFile.model_validate_json((ROOT / relative).read_text(encoding="utf-8"))
        result[relative] = {n: [s.command, *s.args] for n, s in parsed.servers.items()}
    opencode = OpenCodeFile.model_validate_json(
        (ROOT / "opencode.json").read_text(encoding="utf-8")
    )
    result["opencode.json"] = {n: list(s.command) for n, s in opencode.mcp.items()}
    return result


def step_repo_scan() -> None:
    assert offenders(CLOUD_HOST, CLOUD_ALLOWED) == []
    assert offenders(LLAMA_URL, LLAMA_ALLOWED) == []


def step_pi_and_opencode_use_litellm_only() -> None:
    models = PiModels.model_validate_json((ROOT / ".pi/models.json").read_text(encoding="utf-8"))
    assert set(models.providers) == {"litellm"}
    roles = PiRoles.model_validate_json((ROOT / ".pi/model-roles.json").read_text(encoding="utf-8"))
    assert roles.roles
    assert {role.provider for role in roles.roles.values()} == {"litellm"}
    settings = PiSettings.model_validate_json((ROOT / ".pi/settings.json").read_text("utf-8"))
    assert settings.defaultProvider == "litellm"
    opencode = OpenCodeFile.model_validate_json((ROOT / "opencode.json").read_text("utf-8"))
    assert set(opencode.provider) == {"litellm"}
    assert opencode.model.startswith("litellm/")


def step_litellm_roles() -> None:
    entries = read_litellm().model_list
    names = [entry.model_name for entry in entries]
    assert len(names) == len(set(names)), f"duplicate model names: {names}"
    assert set(names) == EXPECTED_ROLES
    sections = llama_section_headers()
    assert sections, "llama-models.ini has no model sections"
    assert len(sections) == len(set(sections)), f"duplicate sections: {sections}"
    parser = read_llama_ini()
    for section in parser.sections():
        assert parser.has_option(section, "model"), f"section {section} has no model key"
    by_name = {entry.model_name: entry for entry in entries}
    for role in sorted(LLAMA_ROLES):
        params = by_name[role].litellm_params
        url = urlparse(params.api_base)
        assert (url.hostname, url.port) == (LLAMA_HOST, LLAMA_PORT), f"{role}: {params.api_base}"
        assert params.model.startswith("openai/"), f"{role} model has no openai/ prefix"
        assert params.model.removeprefix("openai/") in sections, f"{role}: unknown section"
    for entry in entries:
        if entry.model_name not in LOCAL_ROLES:
            host = urlparse(entry.litellm_params.api_base).hostname
            assert host != LLAMA_HOST, f"{entry.model_name} points at {LLAMA_HOST}"


def step_strata_role_and_flags() -> None:
    by_name = {e.model_name: e for e in read_litellm().model_list}
    params = by_name[STRATA_ROLE].litellm_params
    url = urlparse(params.api_base)
    assert (url.hostname, url.port) == (STRATA_HOST, LLAMA_PORT), params.api_base
    command = strata_command()
    assert params.model == "openai/" + command[command.index("--alias") + 1]
    assert "Qwen3.6-35B-A3B" not in llama_section_headers()
    for flag, value in STRATA_FLAGS.items():
        assert command[command.index(flag) + 1] == value, f"{flag} is not {value}"


def step_fallbacks() -> None:
    pairs = fallback_pairs(read_litellm())
    assert pairs <= ALLOWED_FALLBACKS, f"unexpected fallbacks: {sorted(pairs)}"
    for source, target in pairs:
        assert source not in LOCAL_ROLES, f"local role {source} has a fallback"
        assert target not in LOCAL_ROLES, f"{source} falls back to local role {target}"


def step_mcp_files_match() -> None:
    vectors = read_all_mcp()
    expected = vectors[".mcp.json"]
    for relative, servers in vectors.items():
        assert servers == expected, f"{relative} differs from .mcp.json"
        assert servers["playwright"] == PLAYWRIGHT_VECTOR, f"{relative} playwright is not pinned"


def step_role_labels_and_generated_files() -> None:
    roles = yaml.safe_load((ROOT / "models.yaml").read_text(encoding="utf-8"))["roles"]
    assert {name for name, cfg in roles.items() if not cfg["node"]} == LLAMA_ROLES
    assert all(cfg["label"] for cfg in roles.values())
    done = subprocess.run(
        [sys.executable, "bin/generate-model-config.py", "--check"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert (done.returncode, done.stdout.strip()) == (0, "all generated files are up to date")


def test_config_routing_journey() -> None:
    step_repo_scan()
    step_pi_and_opencode_use_litellm_only()
    step_litellm_roles()
    step_strata_role_and_flags()
    step_fallbacks()
    step_mcp_files_match()
    step_role_labels_and_generated_files()
